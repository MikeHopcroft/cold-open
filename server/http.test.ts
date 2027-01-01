import assert from 'node:assert/strict';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import { builtPages, createHttpServer } from './http.ts';

const server = createHttpServer(builtPages(new URL('../dist/client/', import.meta.url)), async () => undefined);
let baseURL: string;

before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  baseURL = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

test('serves the built page, JavaScript, and HEAD requests', async () => {
  const response = await fetch(baseURL);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /text\/html/);
  const html = await response.text();
  assert.match(html, /cold-open/);
  const script = /src="([^"]+\.js)"/.exec(html)?.[1];
  assert(script, 'The built HTML must reference its bundled JavaScript.');

  const asset = await fetch(new URL(script, baseURL));
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type') ?? '', /javascript/);
  assert((await asset.text()).length > 0);

  const head = await fetch(baseURL, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), response.headers.get('content-length'));
  assert.equal(await head.text(), '');
});

test('returns 404 for missing assets and paths outside the asset directory', async () => {
  for (const path of ['/missing.js', '/package.json', '/..%2f..%2fpackage.json']) {
    const response = await fetch(`${baseURL}${path}`);
    assert.equal(response.status, 404, path);
    assert.equal(await response.text(), 'Not found');
  }
});

test('rejects malformed paths and unsupported methods', async () => {
  const malformed = await fetch(`${baseURL}/%ZZ`);
  assert.equal(malformed.status, 400);
  const post = await fetch(baseURL, { method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');
});
