import * as fs from 'node:fs';
import { appendFile, readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { getEncoding } from 'js-tiktoken';
import { ProjectSession } from './api.ts';

const usage = `Usage: node explore.ts [--dir <repo>] [--batch <file>] [--transcript <file>] [--compact] [command]

Commands: tool [positional] [key=value ...]   or   tool {"json": "arguments"}
  outline script/acts depth=2 limit=10
  read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=8-12
  search Bunbury scope=script/acts/act-i limit=5
  search "Lady Bracknell" limit=3
  search CECILY. types=scene fields=text summary=true
  outline script/acts ids=true
  more $next              ($next is the last result's continuation cursor)
  describe scene
Positional argument: address (outline, read), query (search), cursor (more), type (describe).
Use "" for the root address. Lines starting with # are comments. Type exit to quit.`;

const positional: Readonly<Record<string, string>> = {
  outline: 'address', read: 'address', search: 'query', more: 'cursor', describe: 'type',
};
const stringArguments = new Set(['address', 'query', 'scope', 'cursor', 'type', 'revision']);
const listArguments = new Set(['types', 'fields']);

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

function value(key: string, text: string): unknown {
  if (key === 'lines') {
    const range = /^(\d+)-(\d+)$/.exec(text);
    if (range) return { from: Number(range[1]), to: Number(range[2]) };
  }
  if (stringArguments.has(key)) return text;
  if (listArguments.has(key) && !text.startsWith('[')) return text.split(',');
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/** Parses one console command; returns null for blank lines and comments. */
export function parseCommand(line: string): { tool: string; args: Record<string, unknown> } | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  const [tool = '', rest = ''] = trimmed.split(/\s+(.*)/s);
  if (rest.startsWith('{')) return { tool, args: JSON.parse(rest) };
  const args: Record<string, unknown> = {};
  for (const token of tokenize(rest)) {
    if (token.equals > 0) {
      const key = token.text.slice(0, token.equals);
      args[key] = value(key, token.text.slice(token.equals + 1));
    } else {
      const key = positional[tool];
      if (!key || key in args) throw new Error(`Unexpected positional argument "${token.text}" for ${tool}.`);
      args[key] = token.text;
    }
  }
  return { tool, args };
}

async function main(argv: string[]): Promise<void> {
  let dir = fileURLToPath(new URL('./fixture', import.meta.url));
  let batch: string | undefined;
  let transcript: string | undefined;
  let compact = false;
  const command: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--dir') dir = argv[++i]!;
    else if (arg === '--batch') batch = argv[++i]!;
    else if (arg === '--transcript') transcript = argv[++i]!;
    else if (arg === '--compact') compact = true;
    else if (arg === '--help') return console.log(usage);
    else command.push(arg);
  }

  const session = await ProjectSession.open(fs.promises, dir);
  const encoding = getEncoding('o200k_base');
  let next: string | undefined;

  async function run(line: string): Promise<void> {
    let parsed: ReturnType<typeof parseCommand>;
    try {
      parsed = parseCommand(next ? line.replaceAll('$next', next) : line);
    } catch (error) {
      console.log(`! ${(error as Error).message}`);
      return;
    }
    if (!parsed) return;
    if (parsed.tool === 'help') return console.log(usage);
    const result = session.invoke(parsed.tool, parsed.args) as Record<string, any>;
    const json = JSON.stringify(result);
    const tokens = encoding.encode(json).length;
    next = result.truncation?.next ?? result.error?.truncation?.next ?? next;
    const stats = `${json.length} chars, ${tokens} tokens`;
    console.log(`> ${line.trim()}\n${compact ? json : JSON.stringify(result, null, 2)}\n[${stats}]\n`);
    if (transcript) {
      await appendFile(transcript, `### \`${line.trim()}\`\n\n\`\`\`json\n${JSON.stringify(result, null, 2)}\n\`\`\`\n\n${stats}\n\n`);
    }
  }

  console.log(`Project ${dir}\nRevision ${session.revision}\n`);
  if (command.length) return run(command.join(' '));
  if (batch) {
    for (const line of (await readFile(batch, 'utf8')).split(/\r?\n/)) await run(line);
    return;
  }
  const input = createInterface({ input: process.stdin, output: process.stdout });
  console.log('Type help for examples.');
  for (;;) {
    const line = await input.question('> ');
    if (['exit', 'quit'].includes(line.trim())) break;
    await run(line);
  }
  input.close();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2));
