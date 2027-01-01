import type { Reason } from './versions.ts';

/**
 * When to save a version, and when to fold edits. Every limit is here, and nothing
 * else knows them, so changing a rule changes only this file.
 *
 * Restoring a version always saves one first, whatever this says, because both
 * must happen in one transaction.
 */

const minutes = (count: number) => count * 60_000;

/** After the last edit. */
const pause = minutes(5);
/** After the first edit that no version has, while people are still editing. */
const writing = minutes(15);
/** Characters deleted by one edit. */
const largeDeletion = 200;
/** Edits to apply when a draft is loaded. */
const unfolded = 10_000;

/** How often to ask `versionDue`, in milliseconds. */
export const checkEvery = 30_000;

/** What one edit changes, in characters. */
export interface EditSize {
  readonly added: number;
  readonly deleted: number;
}

/** What has happened in a draft since its latest version. */
export interface Activity extends EditSize {
  readonly versionAt: Date;
  readonly firstEditAt: Date;
  readonly lastEditAt: Date;
  readonly edits: number;
}

/** Why to save a version before this edit, if at all. Asked before every edit. */
export function beforeEdit({ deleted }: EditSize): Reason | undefined {
  return deleted >= largeDeletion ? 'deleting' : undefined;
}

/** Why to save a version now, if at all. Asked regularly for each draft with edits that no version has. */
export function versionDue({ firstEditAt, lastEditAt }: Activity, now: Date): Reason | undefined {
  if (now.getTime() - lastEditAt.getTime() >= pause) return 'paused';
  if (now.getTime() - firstEditAt.getTime() >= writing) return 'writing';
  return undefined;
}

/** Whether to fold a draft that has this many edits to apply. Asked after saving a version. */
export function foldDue(edits: number): boolean {
  return edits >= unfolded;
}
