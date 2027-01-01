import { once } from 'node:events';
import type { RequestListener, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer } from 'ws';
import { Database, isId, mayPass, NotFound } from './database.ts';
import type { DatabaseOptions } from './database.ts';
import { startHousekeeping } from './housekeeping.ts';
import { createHttpServer, fromOurPage, Problem } from './http.ts';
import { openLive } from './live.ts';
import type { Live } from './live.ts';
import { acquireLock, pause, whenAborted } from './lock.ts';
import { listProjects, personNamed } from './projects.ts';
import { listVersions } from './versions.ts';

/** The whole server: the page, the API, and live editing on one port. */

/** The largest message a browser may send. An hour offline is far less. */
const largestMessage = 8 * 1024 * 1024;

export interface AppOptions extends DatabaseOptions {
  /** The address of the Postgres database. */
  readonly database: string;
  readonly port: number;
  /** Serves everything but the API. It gets the server, which hot reload needs, before that starts to listen. */
  readonly pages: (server: Server) => RequestListener | Promise<RequestListener>;
  /** Called with what happens, for whoever started it. */
  readonly log?: (message: string) => void;
}

export interface App {
  readonly url: string;
  /** Resolves once drafts can be opened, which is when no other server is running. */
  readonly ready: Promise<void>;
  /** Settles when the server has stopped. Rejects if it cannot go on. */
  readonly stopped: Promise<void>;
  stop(): Promise<void>;
}

/** Until people sign in, they say who they are in the address. Sign-in will replace only this. */
async function identify(database: Database, url: URL): Promise<string> {
  const name = url.searchParams.get('person')?.trim();
  if (!name || name.length > 80) throw new Problem(401, 'Say who you are.');
  return personNamed(database, name);
}

export async function startApp({ database: address, port, pages, afterStep, log = () => undefined }: AppOptions): Promise<App> {
  const database = new Database(address, afterStep ? { afterStep } : {});
  const stopping = new AbortController();
  let live: Live | undefined;

  let page: RequestListener;
  const http = createHttpServer((request, response) => page(request, response), async (method, [what, id = '', part, ...rest], url, body) => {
    if (what === 'health') return { ready: live !== undefined };
    if (!live) throw new Problem(503, 'The server is starting. Try again soon.');
    try {
      if (what === 'projects' && method === 'GET' && !id) return await listProjects(database);
      if (what === 'drafts' && isId(id) && !rest.length) {
        if (part === 'versions' && method === 'GET') return await listVersions(database, id);
        if (part === 'restore' && method === 'POST') {
          const { version } = await body() as { version?: unknown } ?? {};
          if (typeof version !== 'string' || !isId(version)) throw new Problem(400, 'Say which version.');
          await live.restore(id, version, await identify(database, url));
          return undefined;
        }
      }
    } catch (error) {
      if (error instanceof NotFound) throw new Problem(404, error.message);
      throw error;
    }
    throw new Problem(404, 'There is nothing here.');
  });

  const sockets = new WebSocketServer({ noServer: true, maxPayload: largestMessage });
  http.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    socket.on('error', () => undefined);
    if (url.pathname !== '/live') {
      // Hot reload, if there is any, listens for its own.
      if (http.listenerCount('upgrade') === 1) socket.destroy();
      return;
    }
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    if (!fromOurPage(request)) { refuse('403 Forbidden'); return; }
    if (!live) { refuse('503 Service Unavailable'); return; }
    identify(database, url).then((person) => {
      if (!live) { refuse('503 Service Unavailable'); return; }
      sockets.handleUpgrade(request, socket, head, (connection) => {
        if (live) live.connect(connection, new Request(url), person);
        else connection.close(1012);
      });
    }, (error: unknown) => refuse(error instanceof Problem ? '401 Unauthorized' : '503 Service Unavailable'));
  });

  try {
    page = await pages(http);
    http.listen(port, '127.0.0.1');
    await once(http, 'listening');
  } catch (error) {
    await database.close();
    throw error;
  }

  let setReady = () => {};
  const ready = new Promise<void>((resolve) => { setReady = resolve; });
  /** Opens drafts while this is the only server. If it loses the lock, it closes them and waits for it again. */
  const run = async () => {
    while (!stopping.signal.aborted) {
      const lock = await acquireLock(address, stopping.signal, () => log('Waiting for the database, or for another server to stop.'));
      if (!lock) return;
      try {
        // Only now, so that the tables never change under a server that is still running.
        await database.migrate();
        const opened = live = openLive(database);
        const stopHousekeeping = startHousekeeping(database);
        setReady();
        log('Ready.');
        await Promise.race([lock.lost, whenAborted(stopping.signal)]);
        live = undefined;
        await opened.stop();
        await stopHousekeeping();
        if (!stopping.signal.aborted) log('Lost the connection that keeps other servers out, so every draft was closed.');
      } catch (error) {
        if (!mayPass(error)) throw error;
        await pause(1000, stopping.signal);
      } finally {
        await lock.release();
      }
    }
  };
  const close = async () => {
    http.closeAllConnections();
    http.close();
    await database.close();
  };
  const stopped = run().finally(close);
  stopped.catch(() => undefined); // For whoever does not ask.
  const { port: actual } = http.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${actual}`, ready, stopped,
    stop: async () => {
      stopping.abort();
      await stopped.catch(() => undefined);
    },
  };
}
