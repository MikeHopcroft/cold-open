import type { Request, Response } from './protocol.ts';

// The page side of the harness: forwards calls to the worker, which runs the
// core, and exposes them to Playwright as window.harness.call(op, args).

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
let next = 0;

worker.addEventListener('message', (event: MessageEvent<Response>) => {
  const reply = pending.get(event.data.id);
  if (!reply) return;
  pending.delete(event.data.id);
  if ('error' in event.data) reply.reject(Object.assign(new Error(event.data.error.message), { code: event.data.error.code }));
  else reply.resolve(event.data.result);
});

function call(op: Request['op'], args: Record<string, unknown> = {}): Promise<unknown> {
  const id = next++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ id, op, args } satisfies Request);
  });
}

Object.assign(window, { harness: { call } });
