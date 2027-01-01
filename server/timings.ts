import type { Queryable } from './database.ts';

/** How long each kind of work takes, as one row an hour in Postgres. See stats.ts. */

export type Work = 'load' | 'save' | 'version' | 'fold' | 'restore';

const hour = 3_600_000;
/** A busy server saves a row sooner, so that this never holds much. */
const most = 10_000;

interface Sample { readonly since: Date; readonly times: number[] }

export class Timings {
  readonly #database: Queryable;
  readonly #samples = new Map<Work, Sample>();

  constructor(database: Queryable) {
    this.#database = database;
  }

  /** Only work that succeeds counts. */
  async time<T>(work: Work, run: () => Promise<T>): Promise<T> {
    const start = performance.now();
    const result = await run();
    const sample = this.#samples.get(work) ?? { since: new Date(), times: [] };
    this.#samples.set(work, sample);
    sample.times.push(performance.now() - start);
    return result;
  }

  /** Saves what has been measured for an hour, or all of it. */
  async save(all = false): Promise<void> {
    for (const [work, { since, times }] of this.#samples) {
      if (!all && times.length < most && Date.now() - since.getTime() < hour) continue;
      this.#samples.delete(work);
      const sorted = times.sort((a, b) => a - b);
      const at = (share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
      await this.#database.query('insert into timing (work, since, count, median, slow, slowest) values ($1, $2, $3, $4, $5, $6)',
        [work, since, sorted.length, at(0.5), at(0.95), sorted.at(-1)]);
    }
  }
}
