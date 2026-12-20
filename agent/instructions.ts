/**
 * The model's instructions are the Brief section of agent/brief.md. Hosts load
 * the Markdown (Node from disk, the browser through the bundler) and pass it to
 * `instructionsFrom`. The brief's Tools section documents the tool definitions
 * in tools.ts and is not sent to the model.
 */

/** The text of a `## <heading>` section of a markdown document, without its heading. */
export function section(markdown: string, heading: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line === `## ${heading}`);
  if (start === -1) throw new Error(`No "## ${heading}" section.`);
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();
}

/** The instructions in the brief's Markdown. */
export function instructionsFrom(brief: string): string {
  return section(brief, 'Brief');
}
