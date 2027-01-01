import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ModelClient } from '../../agent/loop.ts';
import { loadInstructions } from '../../agent/node/brief.ts';
import { createTranscript } from '../../agent/node/transcript.ts';
import type { Snapshot } from '../../core/merge.ts';
import { textsWithin } from '../../core/project.ts';
import { DraftClient } from './client.ts';
import { Database } from './database.ts';
import { runAgent } from './run.ts';
import { startServer } from './server.ts';
import { DraftStore } from './store.ts';
import { earnest, until } from './test-support.ts';
import { assertValidDraft, indexTree } from './tree.ts';
import type { Node } from './tree.ts';
import { textFields } from './workspace.ts';

/** Larger tasks for the real agent, each with an author who goes on editing nearby. */

type Json = any;
const start = await earnest();
const acts = (start.tree as Json).script.acts as Json[];
const scene = (act: number, number: number) => acts[act - 1].scenes[number - 1] as Json;

interface Edit {
  /** The text to edit, and the words to replace, which must be there. */
  readonly text: string;
  readonly find: string;
  readonly put: string;
}
type AuthorEdit = Edit | ((ana: DraftClient) => Promise<unknown>);

export interface Task {
  readonly request: string;
  /** Made one at a time while the agent works. */
  readonly edits: readonly AuthorEdit[];
  /** Made while it first checks its work. */
  readonly late: AuthorEdit;
  /** Words from `late`, which cannot be there without a check. */
  readonly lateWords: string;
  /** What is wrong with a result, in words. */
  readonly problems: (result: Snapshot) => string[];
}

const all = ({ tree, texts }: Snapshot) => [...textsWithin(tree)].map((id) => texts.get(id)!).join('\n\n');
const flat = (text: string) => text.replace(/\s+/g, ' ');
/** Phrases that the author wrote, which should be there whatever the agent did. */
const missing = (result: Snapshot, ...phrases: string[]) =>
  phrases.filter((phrase) => !flat(all(result)).includes(phrase)).map((phrase) => `the author's "${phrase}" is missing`);
const insertBeat = (parent: string, text: string) => (ana: DraftClient) => ana.change({ op: 'insert', to: { parent, field: 'beats', after: null }, texts: { text } });

const directionScenes = [1, 2, 3, 4].map((number) => scene(1, number).text.$text as string);
const directions = (text: string) => text.match(/\[[^\]]*\]/g) ?? [];
const dialogue = (text: string) => flat(text.replace(/\[[^\]]*\]/g, ' ')).trim();

export const tasks: Record<string, Task> = {
  rename: {
    request: 'In the whole play, rename Algernon\'s imaginary invalid friend from Bunbury to Bosworth. Include words made from his name, '
      + 'such as Bunburying (Bosworthing) and Bunburyist (Bosworthist), and include titles and beats.',
    edits: [
      { text: scene(1, 1).text.$text, find: 'Yes, sir; eight bottles and a pint.', put: 'Yes, sir; eight bottles and a pint. Mr. Bunbury sent his regrets, sir.' },
      { text: scene(1, 2).text.$text, find: 'I have always suspected you of being a\nconfirmed and secret', put: 'I have long suspected you of being a\nhopeless and secret' },
      insertBeat(scene(1, 4).$id, 'Gwendolen wonders aloud who this Bunbury is.'),
      { text: scene(1, 3).title.$text, find: 'Tea with Lady Bracknell', put: 'Tea, and No Cucumbers' },
      (ana) => ana.change({ op: 'move', node: scene(1, 9).$id, to: { parent: acts[0].$id, field: 'scenes', after: scene(1, 10).$id } }),
    ],
    late: { text: scene(3, 7).text.$text, find: 'LADY BRACKNELL.', put: '[A telegram arrives from Bunbury.]\n\nLADY BRACKNELL.' },
    lateWords: 'A telegram arrives',
    problems: (result) => [
      ...(all(result).match(/\w*bunbur\w*/gi) ?? []).map((word) => `"${word}" is left`),
      ...missing(result, 'sent his regrets, sir.', 'I have long suspected you of being a hopeless and secret', 'Gwendolen wonders aloud who this', 'Tea, and No Cucumbers', '[A telegram arrives from'),
    ],
  },
  directions: {
    request: 'Shorten the stage directions (the parts in square brackets) in the first four scenes of Act I, so that none has more than '
      + 'six words. Do not change any dialogue.',
    edits: [
      { text: directionScenes[0]!, find: '[Inspects them, takes two, and sits down on the sofa.]', put: '[Inspects them, sighs, takes two, and sinks down on the sofa.]' },
      { text: directionScenes[1]!, find: 'Got nice neighbours in your part of Shropshire?', put: 'Got nice neighbours in your corner of Shropshire?' },
      { text: directionScenes[2]!, find: 'No cucumbers!', put: '[Staring at the empty plate as if it had insulted him.] No cucumbers!' },
      { text: directionScenes[1]!, find: '[Sitting down on the sofa.]', put: '[Collapsing on the sofa.]' },
      { text: directionScenes[2]!, find: 'You’re quite perfect, Miss Fairfax.', put: 'You’re quite perfect, Miss Fairfax. As ever.' },
    ],
    late: { text: directionScenes[3]!, find: 'JACK.', put: 'JACK.\n[Aside, to nobody in particular, while looking at the ceiling.]' },
    lateWords: 'nobody in particular',
    problems: (result) => [
      ...directionScenes.flatMap((text) => directions(result.texts.get(text)!)).filter((direction) => direction.split(/\s+/).length > 6)
        .map((direction) => `${flat(direction)} is too long`),
      ...directionScenes.flatMap((text, index) => (dialogue(result.texts.get(text)!) === dialogue(start.texts.get(text)!
        .replace('your part of Shropshire', 'your corner of Shropshire').replace('quite perfect, Miss Fairfax.', 'quite perfect, Miss Fairfax. As ever.'))
        ? [] : [`the dialogue of scene ${index + 1} is different`])),
      ...missing(result, 'sinks', 'Collapsing', 'As ever.'),
    ],
  },
  /** The author works somewhere else entirely, so there should be nothing to fix. */
  quiet: {
    request: 'Shorten the stage directions (the parts in square brackets) in the first two scenes of Act I, so that none has more than '
      + 'six words. Do not change any dialogue.',
    edits: [
      { text: scene(2, 1).text.$text, find: 'MISS PRISM.', put: '[The clock strikes.]\n\nMISS PRISM.' },
      { text: scene(3, 1).title.$text, find: 'Dignified Silence', put: 'A Dignified Silence' },
      { text: scene(2, 5).text.$text, find: 'CHASUBLE.', put: '[Mopping his brow.]\n\nCHASUBLE.' },
    ],
    late: { text: scene(3, 7).title.$text, find: 'Moncrieff', put: 'Moncrieff, at Last' },
    lateWords: 'at Last',
    problems: (result) => [
      ...directionScenes.slice(0, 2).flatMap((text) => directions(result.texts.get(text)!)).filter((direction) => direction.split(/\s+/).length > 6)
        .map((direction) => `${flat(direction)} is too long`),
      ...directionScenes.slice(0, 2).flatMap((text, index) => (dialogue(result.texts.get(text)!) === dialogue(start.texts.get(text)!)
        ? [] : [`the dialogue of scene ${index + 1} is different`])),
      ...missing(result, '[The clock strikes.]', 'A Dignified Silence', '[Mopping his brow.]', 'Moncrieff, at Last'),
    ],
  },
  combine: {
    request: 'Combine scenes I.8 and I.9 into one scene. Keep I.8, retitle it "I.8 - An Address, and Sherry", put all the text of I.9 after its own text, '
      + 'and move the beats of I.9 after its own beats. Then delete I.9.',
    edits: [
      { text: scene(1, 9).text.$text, find: 'ALGERNON.', put: '[Rain on the windows.]\n\nALGERNON.' },
      { text: scene(1, 8).text.$text, find: 'Till Monday.', put: 'Till Monday, or until I am found out.' },
      insertBeat(scene(1, 9).$id, 'Lane has already packed.'),
      { text: scene(1, 9).beats[0].text.$text, find: start.texts.get(scene(1, 9).beats[0].text.$text)!, put: 'Lane pours, and says nothing.' },
    ],
    late: { text: scene(1, 8).text.$text, find: 'My own one!', put: 'My own, my only one!' },
    lateWords: 'my only one',
    problems: (result) => {
      const nodes = indexTree(result.tree);
      const eight = nodes.get(scene(1, 8).$id)?.node as Json;
      const inEight = eight ? all({ ...result, tree: eight }) : '';
      const [text, old] = [flat(result.texts.get(eight?.text.$text) ?? ''), flat(start.texts.get(scene(1, 9).text.$text)!)];
      return [
        ...(nodes.has(scene(1, 9).$id) ? ['I.9 is still there'] : []),
        ...(result.texts.get(eight?.title.$text) === 'I.8 - An Address, and Sherry' ? [] : ['the title is wrong']),
        ...(eight?.beats.length === scene(1, 8).beats.length + scene(1, 9).beats.length + 1 ? [] : [`I.8 has ${eight?.beats.length} beats`]),
        ...[...start.texts.get(scene(1, 9).text.$text)!.split('\n\n')].map(flat).filter((part) => !text.includes(part)).map((part) => `I.8 lacks "${part}"`),
        ...(text.split(old.slice(-60)).length > 2 ? ['the text of I.9 is there twice'] : []),
        ...['[Rain on the windows.]', 'or until I am found out.', 'Lane has already packed.', 'Lane pours, and says nothing.', 'My own, my only one!']
          .filter((phrase) => !flat(inEight).includes(phrase)).map((phrase) => `the author's "${phrase}" is not in I.8`),
      ];
    },
  },
};

export async function runTask(client: ModelClient, task: Task, name: string, folder: string): Promise<string> {
  const database = await Database.create();
  const store = new DraftStore(database.url);
  await store.createTables();
  await store.createDraft('main', start.tree, start.texts);
  const server = await startServer(store);
  const ana = new DraftClient({ url: server.url, draft: 'main', author: 'Ana' });
  await until(() => ana.online && ana.text(directionScenes[0]!).length > 0, 'Ana has the draft');
  const make = async (edit: AuthorEdit) => {
    if (typeof edit === 'function') await edit(ana);
    else {
      const text = ana.text(edit.text);
      const at = text.toString().indexOf(edit.find);
      if (at < 0) throw new Error(`"${edit.find}" is not there.`);
      ana.document.transact(() => { text.delete(at, edit.find.length); text.insert(at, edit.put); });
    }
    await until(() => ana.saved, 'Ana is saved');
  };

  const transcript = await createTranscript({ file: join(folder, `${name}.md`), title: `# ${name}\n\n${task.request}` });
  const waiting = [...task.edits];
  const started = Date.now();
  let merged: Snapshot | undefined;
  let mergedAt = 0;
  let lateMade = false;
  try {
    const result = await runAgent({
      store, server, client, draft: 'main', id: 'run', author: 'Agent', instructions: loadInstructions(), request: task.request,
      onMerged: (snapshot) => { if (!merged) [merged, mergedAt] = [snapshot, Date.now()]; },
      onEvent: async (event, part) => {
        if (part === 'check' && event.kind === 'response' && event.step === 1) await transcript.record('# Check');
        await transcript.onEvent(event);
        if (event.kind !== 'response') return;
        // Two for each of the agent's steps, so that all are made before it finishes.
        if (part === 'work') for (const edit of waiting.splice(0, 2)) await make(edit);
        if (part === 'check' && event.step === 1 && !lateMade) { lateMade = true; await make(task.late); }
      },
    });
    const ended = Date.now();
    const landed = await store.loadVersion(result.landing!.after);
    assertValidDraft(landed.tree, (text) => landed.texts.get(text)!);
    const cost = (totals: typeof result.totals.work) => `${totals.steps} steps, ${totals.inputTokens} input tokens (${totals.cachedTokens} cached), ${totals.outputTokens} output`;
    const fields = textFields(landed.tree);
    const report = [
      `## ${name}: ${result.status}`, '',
      `Work: ${cost(result.totals.work)}; ${((mergedAt || ended) - started) / 1000} s`,
      ...result.totals.checks.map((totals, index) => `Check ${index + 1}: ${cost(totals)}`),
      `Checks took ${mergedAt ? (ended - mergedAt) / 1000 : 0} s`,
      `Conflicts: ${result.conflicts.map((each) => (each.kind === 'text' ? `text (${each.parts.length} in ${fields.get(each.text)?.address.split('/').slice(-2).join('/')})` : each.kind)).join(', ') || 'none'}`,
      `Conflicts when landing: ${result.landing!.conflicts.map(({ kind }) => kind).join(', ') || 'none'}`,
      `Edits not made in time: ${waiting.length}`,
      `Problems without any check:${list(merged ? task.problems(merged).filter((problem) => !problem.includes(task.lateWords)) : [])}`,
      `Problems at the end:${list(task.problems(landed))}`,
      `Answer: ${result.answer}`, '',
    ].join('\n');
    await transcript.record(report);
    await writeFile(join(folder, `${name}-acts.txt`), dump(landed));
    return report;
  } finally {
    ana.destroy();
    await server.stop();
    await store.close();
    await database.remove();
  }
}

const list = (items: readonly string[]) => (items.length ? `\n${items.map((item) => `  - ${item}`).join('\n')}` : ' none');

/** The whole play as text, to read by eye. */
function dump({ tree, texts }: Snapshot): string {
  return [...indexTree(tree)].map(([, { address, node }]) => Object.entries(node as Node)
    .filter(([, value]) => (value as Json)?.$text).map(([field, value]) => `${address}/${field}\n${texts.get((value as Json).$text)}`).join('\n\n')).join('\n\n');
}
