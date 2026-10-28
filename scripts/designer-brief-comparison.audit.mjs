import { DatabaseSync } from 'node:sqlite';
import { readFile, mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import { HOME, ensure, exists, safeFolder, writeJson } from './designer-brief-comparison.mjs';

// Read-only progress and retained physical attempts, including pre-observer failures.
const names = process.argv.slice(2); ensure(names.length > 0, 'RUN_NAMES_REQUIRED');
const results = [];
const phaseOf = purpose => purpose === 'research_decision_brief' ? 'new_decision_brief_generation'
  : purpose === 'research_decision_brief_review' ? 'new_decision_brief_review'
  : purpose === 'research_claims' ? 'existing_extraction'
  : purpose === 'research_v3_semantic_review' ? 'existing_semantic_review'
  : purpose === 'research_v3_quote_fidelity' ? 'existing_quote_fidelity'
  : /bound/.test(purpose || '') ? 'existing_bound_evaluation' : 'other_existing_research';
for (const name of names) {
  const folder = await safeFolder(name), database = path.join(folder, 'research.db');
  ensure(await exists(database), 'AUDIT_DATABASE_MISSING');
  const db = new DatabaseSync(database, { readOnly: true });
  try {
    const rows = db.prepare('SELECT id,status,currentStage,error,researchState FROM ValidationRun').all();
    ensure(rows.length === 1, 'SINGLE_RUN_REQUIRED');
    const run = rows[0];
    const operations = db.prepare('SELECT id,scope,key,result FROM ResearchMemoryOperation WHERE userId = ?').all('designer-comparison-isolated-owner');
    const attempts = operations.filter(row => row.scope.startsWith(`research-model:v1:${run.id}:`)).map(row => {
      const data = JSON.parse(row.result);
      return { id: row.id, scope: row.scope, ordinal: data.ordinal, physicalAttempt: data.physicalAttempt, purpose: data.purpose, status: data.status,
        startedAt: data.startedAt, finishedAt: data.finishedAt, unknownOutcomePossible: data.unknownOutcomePossible,
        usageId: data.usageId || null, hasResponse: Boolean(data.response), retryable: data.retryable };
    });
    const summary = { name, runId: run.id, status: run.status, stage: run.currentStage, error: run.error, physicalAttempts: attempts.length,
      responses: attempts.filter(row => row.status === 'response').length, transportFailures: attempts.filter(row => row.status === 'transport_failed').length,
      attempts };
    results.push(summary);
    await mkdir(path.join(folder, 'audit'), { recursive: true });
    await writeJson(path.join(folder, 'audit/physical-attempts.json'), summary);
    await writeJson(path.join(folder, 'audit/controller-state.json'), JSON.parse(run.researchState));
    const observed = [];
    if (await exists(path.join(folder, 'calls'))) for (const filename of (await readdir(path.join(folder, 'calls'))).filter(name => name.endsWith('.finished.json'))) observed.push(JSON.parse(await readFile(path.join(folder, 'calls', filename), 'utf8')));
    const phases = {};
    for (const attempt of attempts) {
      const phase = phaseOf(attempt.purpose);
      const group = phases[phase] ||= { physicalAttempts: 0, persistedResponses: 0, transportFailures: 0, observedHttpResponses: 0,
        knownUsageResponses: 0, reportedInputTokens: 0, reportedOutputTokens: 0, reportedTotalTokens: 0, observedRequestElapsedMs: 0, costUsd: null };
      group.physicalAttempts++; if (attempt.status === 'response') group.persistedResponses++; if (attempt.status === 'transport_failed') group.transportFailures++;
    }
    for (const call of observed) {
      const group = phases[phaseOf(call.purpose)]; if (!group) continue;
      if (call.httpStatus) group.observedHttpResponses++;
      if (call.usageKnown) { group.knownUsageResponses++; group.reportedInputTokens += call.usage?.prompt_tokens || 0; group.reportedOutputTokens += call.usage?.completion_tokens || 0; group.reportedTotalTokens += call.usage?.total_tokens || 0; }
      group.observedRequestElapsedMs += call.elapsedMs || 0;
    }
    for (const group of Object.values(phases)) group.unknownUsageAttempts = group.physicalAttempts - group.knownUsageResponses;
    const manifest = JSON.parse(await readFile(path.join(folder, 'manifest.json'), 'utf8'));
    const claims = db.prepare('SELECT data FROM ResearchClaimV3 WHERE runId = ?').all(run.id).map(row => JSON.parse(row.data));
    const originals = db.prepare('SELECT id,data FROM ResearchEvidence WHERE runId = ?').all(run.id).map(row => ({ id: row.id, ...JSON.parse(row.data) }));
    const originalById = new Map(originals.map(original => [original.id, original]));
    const quoteIssues = claim => (claim.quoteFidelityChecks || []).flatMap(check => check.fields.flatMap(field => field.assertions
      .filter(assertion => ['unsupported', 'uncertain'].includes(assertion.assessment))
      .map(assertion => ({ field: field.fieldRef, assessment: assertion.assessment, fragment: assertion.fragment }))));
    const diagnostics = issues => [...new Set(issues.flatMap(issue => {
      const categories = [];
      if (/单元.*同一/.test(issue.fragment)) categories.push('同源计数的审计说明无法从所选引用原文直接得出');
      if (/来源语境|题名/.test(issue.fragment)) categories.push('使用了所选引用之外的来源语境或标题');
      if (/独立核实/.test(issue.fragment)) categories.push('未独立核实的限制说明被当作引用内事实审核');
      if (/目标人群/.test(issue.fragment)) categories.push('目标人群适配未确认');
      if (/視覺|视觉|事前确认/.test(issue.fragment)) categories.push('短摘录无法支持更具体的视觉或时间解释');
      return categories.length ? categories : ['详见原始字段审核'];
    }))];
    const tally = values => values.reduce((counts, value) => { counts[value] = (counts[value] || 0) + 1; return counts; }, {});
    const comparisonSummary = { protocol: 'designer-comparison-summary-v1', runName: name, runId: run.id, status: run.status, error: run.error,
      comparisonBoundary: 'Report presentation and decision synthesis over one sealed evaluation; not autonomous planning/discovery comparison.',
      inputSha256: manifest.inputSha256, sourceSha256: manifest.sourceSha256, sourceCount: manifest.sourceCount, excerptCount: manifest.excerptCount,
      target: manifest.target, phases, candidateClaims: claims.length,
      semanticRoles: tally(claims.flatMap(claim => claim.semanticReview?.citations || []).map(review => review.role)),
      quoteFidelityVerdicts: tally(claims.flatMap(claim => claim.quoteFidelityChecks || []).map(check => check.verdict)),
      diagnosticLabelsAreHarnessInterpretation: true,
      excludedOrUncertainClaims: claims.filter(claim => claim.quoteFidelityChecks?.some(check => check.verdict !== 'passed')).map(claim => ({
        claimId: claim.id, originalCandidate: claim.statement,
        sources: claim.evidenceIds.map(id => ({ evidenceId: id, url: originalById.get(id)?.url, excerptId: originalById.get(id)?.externalId })),
        verdicts: claim.quoteFidelityChecks.map(check => check.verdict), categories: diagnostics(quoteIssues(claim)), issues: quoteIssues(claim),
        note: 'An overall rejection may concern accompanying reasoning/limitations, not denial of the central quoted event. Verdicts and original checks were not changed.',
      })),
      sourceCoverageAfterQuoteChecks: [...new Set(originals.map(original => original.url))].map(url => {
        const sourceClaims = claims.filter(claim => claim.evidenceIds.some(id => originalById.get(id)?.url === url));
        return { url, passedClaims: sourceClaims.filter(claim => claim.quoteFidelityChecks?.every(check => check.verdict === 'passed')).map(claim => ({
          claimId: claim.id, candidate: claim.statement, effectiveRoles: claim.quoteFidelityChecks.map(check => check.effectiveRole),
        })), note: 'Quote-stage availability only. Final bound statement IDs are listed separately after evaluation sealing.' };
      }),
      elapsedTimeNote: 'Phase request durations are observed HTTP elapsed time, not a claim of total feature runtime. Unknown request usage and fees remain unknown.',
      humanQualityAcceptance: false, conclusionApprovedByHuman: false, costUsd: null };
    if (await exists(path.join(folder, 'latest.json'))) {
      const latest = JSON.parse(await readFile(path.join(folder, 'latest.json'), 'utf8'));
      ensure(!latest.output || path.resolve(latest.output).startsWith(path.resolve(folder) + path.sep), 'AUDIT_OUTPUT_OUTSIDE_RUN');
      if (latest.output && await exists(path.join(latest.output, 'final-run.json'))) {
        const view = JSON.parse(await readFile(path.join(latest.output, 'final-run.json'), 'utf8'));
        await writeJson(path.join(folder, 'audit/controller-run.json'), view);
        comparisonSummary.finalStatus = latest.status;
        comparisonSummary.beforeReport = await exists(path.join(latest.output, 'before-report.md')) ? path.join(latest.output, 'before-report.md') : null;
        comparisonSummary.afterBrief = await exists(path.join(latest.output, 'after-decision-brief.md')) ? path.join(latest.output, 'after-decision-brief.md') : null;
        if (await exists(path.join(latest.output, 'sealed-evaluation.json'))) {
          const sealed = JSON.parse(await readFile(path.join(latest.output, 'sealed-evaluation.json'), 'utf8'));
          Object.assign(comparisonSummary, { sameSealedEvaluationSha256: sealed.sha256, boundStatementCount: sealed.evaluation.boundEvaluation?.statements?.length,
            finalBoundSources: sealed.evaluation.boundEvaluation?.statements?.map(statement => ({ id: statement.id, role: statement.role, kind: statement.kind,
              sources: [...new Set(statement.bindings.map(binding => binding.source.url))] })) });
        }
        const draftCall = observed.find(call => call.purpose === 'research_decision_brief' && call.httpStatus === 200);
        const reviewCall = observed.find(call => call.purpose === 'research_decision_brief_review' && call.httpStatus === 200);
        if (draftCall && reviewCall && latest.status !== 'comparison_ready_for_independent_review') {
          try {
            const responseFor = async call => JSON.parse(await readFile(path.join(folder, 'calls', `${String(call.number).padStart(6, '0')}.response.json`), 'utf8'));
            const draft = JSON.parse((await responseFor(draftCall)).choices[0].message.content);
            const review = JSON.parse((await responseFor(reviewCall)).choices[0].message.content);
            comparisonSummary.rejectedBrief = { isAcceptedResult: false, reviewProvidesReasons: false,
              checks: review.checks.filter(check => check.verdict !== 'bounded').map(check => ({ ...check,
                attemptedText: check.id.split('.').reduce((value, key) => value?.[key], draft) || null })),
              note: 'These are preserved rejected draft fragments, not a report or manually repaired answer. Review returned IDs/verdicts only.' };
          } catch { comparisonSummary.rejectedBrief = { isAcceptedResult: false, parseable: false }; }
        }
        if (await exists(path.join(latest.output, 'comparison.json'))) {
          const compared = JSON.parse(await readFile(path.join(latest.output, 'comparison.json'), 'utf8'));
          Object.assign(comparisonSummary, { sameSealedEvaluationSha256: compared.sameEvaluationSha256, question: compared.brief.frame.question,
            recommendation: compared.brief.content.recommendation, findingCount: compared.brief.content.findings.length, alternativeCount: compared.brief.content.alternatives.length,
            unknownCount: compared.brief.content.unknowns.length, nextStepMethod: compared.brief.content.nextStep.method,
            boundStatementCount: compared.evaluation.boundEvaluation?.statements?.length, briefReviewStatus: compared.brief.review.status,
            finalBoundSources: compared.evaluation.boundEvaluation?.statements?.map(statement => ({ id: statement.id, role: statement.role, kind: statement.kind, sources: [...new Set(statement.bindings.map(binding => binding.source.url))] })) });
        }
      }
    }
    await writeJson(path.join(folder, 'audit/comparison-summary.json'), comparisonSummary);
  } finally { db.close(); }
}
const summary = { observedAt: new Date().toISOString(), runs: results.map(({ attempts, ...summary }) => summary),
  physicalAttemptsAllListedRuns: results.reduce((n, run) => n + run.physicalAttempts, 0),
  responseAttemptsAllListedRuns: results.reduce((n, run) => n + run.responses, 0),
  note: 'All physical attempts count, including DNS failures before the HTTP observer was attached. No response means usage is not known; it is not asserted free.' };
await writeJson(path.join(HOME, 'cumulative-audit.json'), summary);
console.log(JSON.stringify(summary));
