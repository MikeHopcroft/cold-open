import pg from 'pg';

/**
 * Lets only one server at a time open drafts. Two would each have their own copy of
 * an open draft, and people on one would not see what people on the other type.
 * Postgres gives up the lock when the connection that holds it ends, however it ends.
 */

/** Any number, as long as it is always the same. */
const serverLock = 7_301_946;
const retryEvery = 250;
/** Well within the time that Postgres takes to notice a server that has vanished, so that the old one always stops first. */
const checkEvery = 3_000;

export interface ServerLock {
  /** Resolves when the lock may be gone. */
  readonly lost: Promise<void>;
  release(): Promise<void>;
}

/** Waits until this is the only server. Undefined if `signal` stops it first. */
export async function acquireLock(url: string, signal: AbortSignal, onWait: () => void = () => undefined): Promise<ServerLock | undefined> {
  for (let waited = false; !signal.aborted; await pause(retryEvery, signal)) {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2000, query_timeout: 3000, keepAlive: true });
    let lose = () => {};
    const lost = new Promise<void>((resolve) => { lose = resolve; });
    client.on('error', () => lose());
    client.on('end', () => lose());
    try {
      await client.connect();
      // If this computer vanishes, Postgres notices after about 30 seconds instead of two hours.
      await client.query('set tcp_keepalives_idle = 10; set tcp_keepalives_interval = 5; set tcp_keepalives_count = 4');
      const { rows: [row] } = await client.query<{ locked: boolean }>('select pg_try_advisory_lock($1) as locked', [serverLock]);
      if (row!.locked) {
        const check = setInterval(() => { client.query('select 1').catch(() => lose()); }, checkEvery);
        void lost.then(() => clearInterval(check));
        return {
          lost,
          release: async () => {
            lose();
            await client.end().catch(() => undefined);
          },
        };
      }
    } catch {
      // Postgres may be starting. Try again.
    }
    await client.end().catch(() => undefined);
    if (!waited) onWait();
    waited = true;
  }
  return undefined;
}

export function whenAborted(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener('abort', () => resolve(), { once: true });
  });
}

export function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) { resolve(); return; }
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, milliseconds);
    signal.addEventListener('abort', done);
  });
}
