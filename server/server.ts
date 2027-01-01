import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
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

export function createAppServer(assets = new URL('../client/', import.meta.url)) {
  const assetDirectory = resolve(fileURLToPath(assets));
  return createServer((request, response) => {
    serve(request, response, assetDirectory).catch((error: unknown) => {
      console.error('Unable to serve request:', error);
      response.writeHead(500);
      response.end('Internal server error');
    });
  });
}
