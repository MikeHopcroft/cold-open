import * as fs from 'node:fs';
import { appendFile, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { getEncoding } from 'js-tiktoken';
import { ProjectSession } from './api.ts';
import type { JournalFilesystem } from './journal.ts';
import { createFixtureRepository } from './workspace.ts';

const checkout = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');

const usage = `Usage: node explore.ts [--dir <repo>] [--writable] [--batch <file>] [--transcript <file>] [--compact] [command]
       node explore.ts --new-workspace

Commands: tool [positional] [key=value ...]   or   tool {"json": "arguments"}
  outline script/acts depth=2 limit=10
  read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=8-12
  search Bunbury scope=script/acts/act-i limit=5
  search "Lady Bracknell" limit=3
  search CECILY. types=scene fields=text summary=true
  search lose wholeWord=true caseSensitive=false
  outline script/acts ids=true
  more $next              ($next is the last result's continuation cursor)
  describe scene
  edit replaceText field=<text field> find="old text" replace="new text" [expectedCount=2] [dryRun=true]
  edit setField field=<field> value="new value"
  edit retitle node=<node> title="New title"
  edit annotate field=<text field> slug=<slug> body="Note" [find="quote" [findEnd="end quote"]] [lines=1-33]
  edit setSlug node=<node> slug=<new-slug>
  edit freshenSlug node=<node>
  edit move node=<node> [through=<last sibling>] toCollection=<collection> [after=<sibling> | atStart=true]
  edit {"operations": [{"op": "insert", "collection": "<collection>", "label": "@new", "value": {"$slug": "...", ...}}, ...]}
  edit {"operations": [ ... ], "dryRun": true}     (several operations in one batch)
  status
  changes HEAD [to=<commit>] [scope=<address>]   (from HEAD or a commit ID to the working copy)
  commit "One-line summary"
  history [address] [limit=5]
Positional argument: address (outline, read, history), query (search), cursor (more), type (describe),
op (edit), from (changes), summary (commit).
Editing and the history tools require --writable on a disposable repository from --new-workspace; edits fill in
the current revision automatically. Use / or "" for the root address. Lines starting with # are comments.
Type exit to quit. Batch files must be UTF-8. Failed commands exit with code 1 and appear in the transcript.`;

const positional: Readonly<Record<string, string>> = {
  outline: 'address', read: 'address', search: 'query', more: 'cursor', describe: 'type', edit: 'op',
  changes: 'from', commit: 'summary', history: 'address',
};
const stringArguments = new Set([
  'address', 'query', 'scope', 'cursor', 'type', 'revision', 'op', 'field', 'find', 'replace', 'node', 'title',
  'from', 'to', 'slug', 'body', 'findEnd', 'collection', 'toCollection', 'after', 'through', 'label',
]);
const listArguments = new Set(['types', 'fields']);
const batchArguments = new Set(['revision', 'dryRun']);

interface Token {
  readonly text: string;
  readonly equals: number;
}

function tokenize(line: string): Token[] {
  const tokens: Token[] = [];
  let text = '';
  let equals = -1;
  let quoted = false;
  let started = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!;
    if (quoted) {
      if (char === '\\' && line[i + 1] === '"') text += line[++i];
      else if (char === '"') quoted = false;
      else text += char;
    } else if (char === '"') {
      quoted = started = true;
    } else if (/\s/.test(char)) {
      if (started) tokens.push({ text, equals });
      text = '';
      equals = -1;
      started = false;
    } else {
      if (char === '=' && equals === -1) equals = text.length;
      text += char;
      started = true;
    }
  }
  if (quoted) throw new Error('Unterminated quote.');
  if (started) tokens.push({ text, equals });
  return tokens;
}

function value(tool: string, key: string, text: string): unknown {
  if ((key === 'address' || key === 'scope') && text === '/') return '';
  if (key === 'lines') {
    const range = /^(\d+)-(\d+)$/.exec(text);
    if (range) return { from: Number(range[1]), to: Number(range[2]) };
  }
  // search's summary is a boolean; commit's is text.
  if (stringArguments.has(key) || (tool === 'commit' && key === 'summary')) return text;
  if (listArguments.has(key) && !text.startsWith('[')) return text.split(',');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

type Parsed = { tool: string; args: Record<string, unknown> };

function parseTokens(tool: string, tokens: readonly Token[]): Parsed {
  const args: Record<string, unknown> = {};
  for (const token of tokens) {
    const key = token.equals > 0 ? token.text.slice(0, token.equals) : '';
    if (/^[A-Za-z]+$/.test(key)) {
      args[key] = value(tool, key, token.text.slice(token.equals + 1));
    } else {
      const name = positional[tool];
      if (!name || name in args) throw new Error(`Unexpected positional argument "${token.text}" for ${tool}.`);
      args[name] = value(tool, name, token.text);
    }
  }
  if (tool === 'edit' && typeof args.op === 'string') {
    // Shorthand for one operation: edit replaceText field=... find=... replace=...
    const operation: Record<string, unknown> = {};
    const batch: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(args)) (batchArguments.has(key) ? batch : operation)[key] = item;
    return { tool, args: { ...batch, operations: [operation] } };
  }
  return { tool, args };
}

/** Parses one console command; returns null for blank lines and comments. */
export function parseCommand(line: string): Parsed | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  const [tool = '', rest = ''] = trimmed.split(/\s+(.*)/s);
  if (rest.startsWith('{')) return { tool, args: JSON.parse(rest) };
  return parseTokens(tool, tokenize(rest));
}

/** Parses a command already split into arguments by the shell, so quoting is preserved. */
export function parseArguments(argv: readonly string[]): Parsed {
  const [tool = '', ...rest] = argv;
  if (rest[0]?.startsWith('{')) return { tool, args: JSON.parse(rest.join(' ')) };
  return parseTokens(tool, rest.map((text) => ({ text, equals: text.indexOf('=') })));
}

async function main(argv: string[]): Promise<void> {
  let dir = fileURLToPath(new URL('./fixture', import.meta.url));
  let batch: string | undefined;
  let transcript: string | undefined;
  let compact = false;
  let writable = false;
  const command: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--dir') dir = argv[++i]!;
    else if (arg === '--batch') batch = argv[++i]!;
    else if (arg === '--transcript') transcript = argv[++i]!;
    else if (arg === '--compact') compact = true;
    else if (arg === '--writable') writable = true;
    else if (arg === '--new-workspace') {
      const { workspace } = await createFixtureRepository();
      console.log(`Workspace ${workspace.directory}\nRepository ${workspace.repositoryDirectory}`);
      console.log('Use --dir <repository> --writable to edit it. It is retained until removed manually.');
      return;
    } else if (arg === '--help') return console.log(usage);
    else command.push(arg);
  }

  let session: ProjectSession;
  if (writable) {
    // Never edit the committed fixture or anything else inside the ColdOpen checkout.
    const target = await realpath(resolve(dir));
    const inside = relative(await realpath(checkout), target);
    if (!isAbsolute(inside) && !inside.startsWith('..')) {
      console.log(`! Refusing --writable inside the ColdOpen checkout: ${target}. Use --new-workspace.`);
      process.exitCode = 1;
      return;
    }
    session = await ProjectSession.openWritable(fs as unknown as JournalFilesystem, target);
  } else {
    session = await ProjectSession.open(fs.promises, dir);
  }
  const encoding = getEncoding('o200k_base');
  let next: string | undefined;

  async function record(display: string, body: string): Promise<void> {
    console.log(`> ${display}\n${body}\n`);
    if (transcript) await appendFile(transcript, `### \`${display}\`\n\n${body}\n\n`);
  }

  async function run(display: string, parse: () => Parsed | null): Promise<void> {
    let parsed: Parsed | null;
    try {
      parsed = parse();
    } catch (error) {
      process.exitCode = 1;
      return record(display, `! Console error: ${(error as Error).message}`);
    }
    if (!parsed) return;
    if (parsed.tool === 'help') return console.log(usage);
    // Like the planned agent adapter, the console supplies the session's current revision.
    if (parsed.tool === 'edit' && parsed.args.revision === undefined) parsed.args.revision = session.revision;
    const result = await session.invoke(parsed.tool, parsed.args) as Record<string, any>;
    if (result.error) process.exitCode = 1;
    const json = JSON.stringify(result);
    const tokens = encoding.encode(json).length;
    next = result.truncation?.next ?? result.error?.truncation?.next ?? next;
    const stats = `${json.length} chars, ${tokens} tokens`;
    console.log(`> ${display}\n${compact ? json : JSON.stringify(result, null, 2)}\n[${stats}]\n`);
    if (transcript) {
      await appendFile(transcript, `### \`${display}\`\n\n\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\`\n\n${stats}\n\n`);
    }
  }

  const substitute = (text: string): string => (next ? text.replaceAll('$next', next) : text);
  console.log(`Project ${dir}\nRevision ${session.revision}\n`);
  if (command.length) {
    return run(command.map((arg) => (/[\s"]/.test(arg) || !arg ? JSON.stringify(arg) : arg)).join(' '),
      () => parseArguments(command.map(substitute)));
  }
  if (batch) {
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(batch));
    } catch {
      process.exitCode = 1;
      return record(`--batch ${batch}`, '! Console error: the batch file is not valid UTF-8; save it as UTF-8.');
    }
    for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
      await run(line.trim(), () => parseCommand(substitute(line)));
    }
    return;
  }
  const input = createInterface({ input: process.stdin, output: process.stdout });
  console.log('Type help for examples.');
  for (;;) {
    const line = await input.question('> ');
    if (['exit', 'quit'].includes(line.trim())) break;
    await run(line.trim(), () => parseCommand(substitute(line)));
  }
  input.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
