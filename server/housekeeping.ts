import type { Database } from './database.ts';
import { foldEdits } from './drafts.ts';
import { checkEvery, foldDue, versionDue } from './policy.ts';
import type { Activity } from './policy.ts';
import { createVersion } from './versions.ts';

/**
 * Saves versions and folds edits when the policy says so. It keeps nothing in
 * memory: what happened in each draft is read from Postgres, so a server that
 * starts again carries on where the last one stopped.
 */

/** Every draft with edits that no version has. Times come from Postgres, whose clock the edits use. */
async function readActivity(database: Database): Promise<{ draft: string; now: Date; activity: Activity }[]> {
  const { rows } = await database.pool.query<Activity & { draft: string; now: Date }>(`
    select e.draft, now(), v.created_at as "versionAt", min(e.saved_at) as "firstEditAt", max(e.saved_at) as "lastEditAt",
      count(*)::integer as edits, sum(e.added)::integer as added, sum(e.deleted)::integer as deleted
    from text_edit e join draft d on d.id = e.draft join version v on v.id = d.head
    where e.version is null group by e.draft, v.created_at`);
  return rows.map(({ draft, now, ...activity }) => ({ draft, now, activity }));
}

/** Goes through the drafts once. */
export async function tidy(database: Database): Promise<void> {
  for (const { draft, now, activity } of await readActivity(database)) {
    const reason = versionDue(activity, now);
    if (!reason) continue;
    try {
      await createVersion(database, draft, null, reason);
      const { rows: [row] } = await database.pool.query<{ edits: number }>(
        'select count(*)::integer as edits from text_edit where draft = $1 and not folded', [draft]);
      if (foldDue(row!.edits)) await foldEdits(database, draft);
    } catch (error) {
      // The others should not have to wait for this one, and the next round tries it again.
      console.error(`Could not save a version of draft ${draft}:`, (error as Error).message);
    }
  }
}

/** Starts at once, and then goes on regularly. The result stops it. */
export function startHousekeeping(database: Database, every = checkEvery): () => Promise<void> {
  const stop = new AbortController();
  const running = (async () => {
    while (!stop.signal.aborted) {
      try {
        await tidy(database);
        await database.timings.save();
      } catch (error) {
        console.error('Housekeeping failed:', (error as Error).message);
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, every);
        stop.signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      });
    }
    await database.timings.save(true).catch(() => undefined);
  })();
  return async () => {
    stop.abort();
    await running;
  };
}
