import { readFileSync } from 'node:fs';
import { checkEdit } from './check-edits.ts';
import { checkRead, editCards, loadFixture, readCards } from './regression.ts';

/**
 * Checks a regression run's answers file against the keys.
 *
 *   node spikes/browser-git-authoring/eval/check-regression.ts <answers.json>
 *   node spikes/browser-git-authoring/eval/check-regression.ts --cards     (list cards and answer shapes)
 */

const [argument, flag] = process.argv.slice(2);
if (!argument) throw new Error('Usage: check-regression.ts <answers.json> [--read-only] | --cards');
// --read-only checks only the read cards, for repeated read runs.
const readOnly = flag === '--read-only';
if (argument === '--cards') {
  for (const card of [...readCards, ...editCards]) console.log(`${card.id}\t${card.shape}`);
} else {
  const answers = JSON.parse(readFileSync(argument, 'utf8').replace(/^\uFEFF/, '')) as Record<string, any>;
  const fixture = loadFixture();
  const rows: [string, string][] = [];
  for (const card of readCards) {
    const reason = checkRead(card, answers[card.id], fixture);
    rows.push([card.id, reason ? `FAIL: ${reason}` : 'PASS']);
  }
  for (const card of readOnly ? [] : editCards) {
    const answer = answers[card.id];
    if (typeof answer?.repository !== 'string') {
      rows.push([card.id, 'FAIL: no repository']);
      continue;
    }
    const edit = await checkEdit(card.id, answer.repository);
    const reason = !edit.passed ? `files differ from "${edit.name}": ${edit.diff.join(', ')}` : card.check?.(answer) ?? null;
    rows.push([card.id, reason ? `FAIL: ${reason}` : `PASS (${edit.name})`]);
  }
  const unknown = Object.keys(answers).filter((id) => !rows.some(([card]) => card === id));
  for (const [id, result] of rows) console.log(`${id.padEnd(4)} ${result}`);
  if (unknown.length) console.log(`Ignored answers for cards outside the set: ${unknown.join(', ')}`);
  const passed = rows.filter(([, result]) => result.startsWith('PASS')).length;
  console.log(`${passed}/${rows.length} passed`);
  process.exitCode = passed === rows.length ? 0 : 1;
}
