import { readFileSync } from 'node:fs';

/**
 * The model's instructions: the Brief section of eval/agent-brief.md, so the
 * agent loop and console evaluations share one text. The brief's Tools section
 * becomes the tool definitions (tools.ts) and its Console section applies only
 * to console runs.
 */

export const briefPath = new URL('../eval/agent-brief.md', import.meta.url);

/** The text of a `## <heading>` section of a markdown document, without its heading. */
export function section(markdown: string, heading: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line === `## ${heading}`);
  if (start === -1) throw new Error(`No "## ${heading}" section.`);
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();
}

export function loadInstructions(): string {
  return section(readFileSync(briefPath, 'utf8'), 'Brief');
}
