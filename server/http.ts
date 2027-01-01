import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, RequestListener, Server, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const contentTypes: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

async function serve(
  request: IncomingMessage,
  response: ServerResponse,
  assetDirectory: string,
) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405, { Allow: 'GET, HEAD' });
    response.end('Method not allowed');
    return;
  }

  let pathname: string;
  try {
    pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname);
  } catch (error) {
    if (!(error instanceof URIError || error instanceof TypeError)) throw error;
    response.writeHead(400);
    response.end('Bad request');
    return;
  }

  const file = resolve(assetDirectory, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (!file.startsWith(`${assetDirectory}${sep}`) || file.includes('\0')) {
    response.writeHead(404);
    response.end('Not found');
    return;
  }

  let body: Buffer;
  try {
    body = await readFile(file);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !('code' in error) ||
      !['ENOENT', 'ENOTDIR', 'EISDIR'].includes(String(error.code))
    ) {
      throw error;
    }
    response.writeHead(404);
    response.end('Not found');
    return;
  }

  response.writeHead(200, {
    'Content-Type': contentTypes[extname(file)] ?? 'application/octet-stream',
    'Content-Length': body.length,
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

/** The built page and its files. */
export function builtPages(assets = new URL('../client/', import.meta.url)): RequestListener {
  const assetDirectory = resolve(fileURLToPath(assets));
  return (request, response) => {
    serve(request, response, assetDirectory).catch((error: unknown) => {
      console.error('Unable to serve request:', error);
      response.writeHead(500);
      response.end('Internal server error');
    });
  };
}

/**
 * Whether a request comes from our own page. The server listens only on this
 * computer, but any website that someone visits can make their browser call it.
 * The host is checked too, because a website can point its own name at this computer.
 */
export function fromOurPage({ headers: { host = '', origin } }: IncomingMessage): boolean {
  return /^(?:127\.0\.0\.1|localhost)(?::\d+)?$/.test(host) && (origin === undefined || origin === `http://${host}`);
}

/** What the API may answer with instead of a result. */
export class Problem extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type Api = (method: string, path: readonly string[], url: URL, body: () => Promise<unknown>) => Promise<unknown>;

/** Everything under /api/ goes to the API, as JSON, and everything else to the pages. */
export function createHttpServer(pages: RequestListener, api: Api): Server {
  return createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) { pages(request, response); return; }
    const answer = (status: number, value: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(value ?? null));
    };
    if (!fromOurPage(request)) { answer(403, { error: 'Only pages from this server may ask.' }); return; }
    api(request.method ?? 'GET', url.pathname.slice('/api/'.length).split('/'), url, () => readJson(request)).then(
      (value) => answer(200, value),
      (error: unknown) => {
        if (error instanceof Problem) answer(error.status, { error: error.message });
        else {
          console.error(`${request.method} ${url.pathname} failed:`, (error as Error).message);
          answer(500, { error: 'Something went wrong.' });
        }
      },
    );
  });
}

const largestBody = 1_000_000;

async function readJson(request: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > largestBody) throw new Problem(413, 'That is too large.');
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
  } catch {
    throw new Problem(400, 'The request must be JSON.');
  }
}
