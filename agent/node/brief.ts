import { readFileSync } from 'node:fs';
import { instructionsFrom } from '../instructions.ts';

/** The brief's location in the source tree; compiled code would need it copied (docs/architecture.md). */
export const briefPath = new URL('../brief.md', import.meta.url);

export function loadInstructions(): string {
  return instructionsFrom(readFileSync(briefPath, 'utf8'));
}
