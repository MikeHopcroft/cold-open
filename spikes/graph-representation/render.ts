import assert from 'node:assert/strict';
import { bytes } from './read.ts';
import type { GraphSnapshot, Page, TextHandle } from './read.ts';
import type { Difference, Location } from './compare.ts';

export function renderJson<T>(result: Page<T>): string { return JSON.stringify(result); }
export function renderAgent<T>(result: Page<T>, maxBytes = 32_768): string {
  const lines = [
    `GENERATED VIEW ${JSON.stringify({
      query: result.query, revisions: result.revisions, collection: result.collection,
      selection: result.selection, coverage: result.coverage,
    })}`,
    'DATA (JSON-quoted stored values; endpoint facts do not establish original commands):',
    ...result.items.map((row) => JSON.stringify(row)),
  ];
  const text = lines.join('\n');
  assert(Number.isSafeInteger(maxBytes) && maxBytes > 0 && Buffer.byteLength(text) <= maxBytes,
    'Agent rendering exceeds byte budget; request a smaller page/projection.');
  return text;
}
export interface TextPair {
  entryId: string;
  before: TextHandle | null;
  after: TextHandle | null;
  beforeField: string | null;
  afterField: string | null;
  beforeLocation: Location | null;
  afterLocation: Location | null;
}
export interface ClientComparison {
  revisions: string[];
  coverage: Page<Difference>['coverage'];
  structural: Difference[];
  prose: TextPair[];
}
export function clientComparison(result: Page<Difference>): ClientComparison {
  const prose: TextPair[] = [];
  for (const row of result.items) {
    if (row.kind !== 'entry' || !row.valueChanged) continue;
    const a = row.before?.value;
    const b = row.after?.value;
    if (a?.type !== 'text' && b?.type !== 'text') continue;
    prose.push({
      entryId: row.entryId,
      before: a && (a.type === 'text' || a.type === 'string') ? a.handle : null,
      after: b && (b.type === 'text' || b.type === 'string') ? b.handle : null,
      beforeField: row.before?.location.field ?? null,
      afterField: row.after?.location.field ?? null,
      beforeLocation: row.before?.location ?? null,
      afterLocation: row.after?.location ?? null,
    });
  }
  return {
    revisions: result.revisions, coverage: result.coverage, prose,
    structural: result.items.filter((row) => row.kind !== 'entry' || row.locationChanged
      || !prose.some(({ entryId }) => entryId === row.entryId)),
  };
}
export function openTextPair(
  pair: TextPair, before: GraphSnapshot, after: GraphSnapshot, maxBytes = 16_384,
): { entryId: string; before: string | null; after: string | null } {
  const result = {
    entryId: pair.entryId,
    before: pair.before ? before.text(pair.before, 0, undefined, maxBytes).text : null,
    after: pair.after ? after.text(pair.after, 0, undefined, maxBytes).text : null,
  };
  assert(bytes(result) <= maxBytes, 'Text-diff adapter exceeds byte budget; retrieve text slices separately.');
  return result;
}
