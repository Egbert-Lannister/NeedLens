/** Exact final-step diagnostic, not a new model result or repaired research. */
import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

it('replays the frozen R2 aggregate response through the real final compiler without network or DB', async () => {
  vi.stubGlobal('fetch', () => { throw Error('NO_NETWORK_DIAGNOSTIC'); });
  const batch = path.resolve('prisma/backups/verification/bench-v07/same-material-bound-20261015-r2-sparse');
  const execution = path.join(batch, 'executions/2026-10-15T12-49-28-942Z-bdcdce6d');
  const pins = {
    'session.json': '011f13e5521ebb53c89e6a695c4d5e719eb498797bba17a1bb7354dc5d8116d3',
    'checkpoint.json': '0f8d33d045ab7ea22aa42e969c31bf83757bf1a57b5fc96c5bdc41bc79eeba90',
    'calls/000054.response.raw.json': 'b1dc2f66b6404bd1e51b6aa50c027546743790a5c0a2795fca3e5dd6552b5069',
    'steps/000068.finished.json': 'de3b44bfdf940f936d7cd53166d10e04001fc2ae4e8ce15e929514610dbdacf2',
  };
  const read = (name: keyof typeof pins) => {
    const bytes = readFileSync(path.join(execution, name));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(pins[name]);
    return JSON.parse(bytes.toString());
  };
  const session = read('session.json'), checkpoint = read('checkpoint.json');
  const raw = read('calls/000054.response.raw.json'), step = read('steps/000068.finished.json');
  const response = JSON.parse(raw.choices[0].message.content);
  const model = vi.fn(async (_owner, purpose, _system, _input, schema) => {
    expect(purpose).toBe('research_v3_bound_aggregate');
    return { data: schema.parse(response), usage: step.responseAudit[0].usage };
  });
  vi.doMock(path.join(batch, 'current-source/src/lib/research/model.ts'), () => ({ researchJson: model }));
  try {
    const actual = await vi.importActual<typeof import('../src/lib/research/v3/bound-evaluation')>(path.join(batch, 'current-source/src/lib/research/v3/bound-evaluation.ts'));
    const before = JSON.stringify(checkpoint);
    let failure: unknown;
    try { await actual.nextBoundEvaluation(session.input, checkpoint); }
    catch (error) { failure = error; }
    expect(model).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(checkpoint)).toBe(before);
    expect(failure).toBeInstanceOf(Error);
    console.log('EXACT_FINALIZATION_DIAGNOSTIC', JSON.stringify({
      errorName: (failure as Error).name,
      message: (failure as Error).message,
      stack: (failure as Error).stack?.split('\n').slice(0, 8),
      replayedProviderResponses: 1, realModelCalls: 0, databaseWrites: 0,
      researchAccepted: false,
    }));
    for (const name of Object.keys(pins) as Array<keyof typeof pins>) read(name);
  } finally { vi.unstubAllGlobals(); }
});
