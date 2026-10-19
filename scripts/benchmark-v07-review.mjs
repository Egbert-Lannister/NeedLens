/** Local deterministic review aid. No network, model calls or business DB access. */
import { readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const directory = path.resolve(process.argv[2] || "");
const allowed = path.join(root, "prisma", "backups", "verification", "bench-v07") + path.sep;
if (!directory.startsWith(allowed)) throw new Error("Choose an isolated benchmark arm beneath verification/bench-v07");
const metrics = JSON.parse(await readFile(path.join(directory, "metrics.json"), "utf8"));
const data = JSON.parse(await readFile(path.join(directory, `blind-${metrics.blindId}.json`), "utf8"));
const evidence = data.evidence || [];
const outputs = data.legacyOutputs?.length ? data.legacyOutputs.map(output => {
  try { const value = JSON.parse(output.content); return value.markdown || output.content; } catch { return output.content; }
}) : [data.report || ""];
const report = [...new Set(outputs)].join("\n\n");
const counts = values => Object.fromEntries([...new Set(values)].sort().map(value => [value, values.filter(item => item === value).length]));
const rootUrl = item => { try { const url = new URL(item.url); url.hash = ""; for (const key of [...url.searchParams.keys()]) if (key.startsWith("utm_")) url.searchParams.delete(key); return url.href; } catch { return item.url; } };
const references = [...report.matchAll(/\[evidence:([^\]\r\n]+)\]/g)].map(match => match[1]);
const byId = new Map(evidence.map(item => [item.id, item]));
const quotationCheck = citations => ({
  total: citations.length,
  missingOriginals: citations.filter(citation => !byId.has(citation.evidenceId)).length,
  nonExactOriginals: citations.filter(citation => typeof citation.quote !== "string" || !citation.quote.trim()
    || !byId.get(citation.evidenceId)?.text.includes(citation.quote)).length,
  meaning: citations.length ? "Identity and transcription checks only; interpretation not assessed" : "No citations in this category; not a pass",
});
const findings = data.evaluation?.hypotheses || [];
const output = {
  reviewedAt: new Date().toISOString(), blindId: metrics.blindId,
  reviewer: "Deterministic local script; not human or model semantic approval",
  originalStatus: metrics.status, evidenceRecords: evidence.length,
  evidenceBySource: counts(evidence.map(item => item.sourceId)),
  sourceLanguageRecords: counts(evidence.map(item => `${item.sourceId}:${item.language}`)),
  exactTextUnique: new Set(evidence.map(item => createHash("sha256").update(item.text.normalize("NFKC").replace(/\s+/g, " ")).digest("hex"))).size,
  distinctContentRootUrls: new Set(evidence.map(rootUrl)).size,
  independenceWarning: "URL count, original ID count and record count do not establish independent perspectives; one thread's repeated statements must be assessed semantically.",
  uniqueReportArtifacts: new Set(outputs).size, emittedReportArtifacts: outputs.length,
  evidenceIdReferences: references.length, missingReferencedIds: references.filter(id => !byId.has(id)).length,
  originalQuotationChecks: {
    verdict: quotationCheck(findings.flatMap(finding => finding.citations || [])),
    background: quotationCheck(findings.flatMap(finding => finding.contextCitations || [])),
    aiInterpretationAudit: quotationCheck(data.evaluation?.semanticReviewSummary?.audits || []),
  },
  inlineHttpLinks: [...report.matchAll(/https?:\/\/\S+/g)].length,
  citationAcceptance: references.length ? "Exact and semantic mapping still requires review" : "No structured evidence references; zero missing IDs is not a citation pass",
  semanticReview: "not_performed_by_this_script", humanReview: "not_performed",
};
await writeFile(path.join(directory, "engineering-citation-check.json"), JSON.stringify(output, null, 2) + "\n");
console.log(JSON.stringify(output, null, 2));
