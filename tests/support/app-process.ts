import { startApp } from '../../server/app.ts';

/**
 * The whole server in a process of its own, which the crash tests kill. The parent
 * may name the step at which it should kill itself.
 */

let crashAt: string | undefined;
process.on('message', (step: string) => { crashAt = step; });
process.on('disconnect', () => process.exit());
const app = await startApp({
  database: process.env.DATABASE_URL!, port: 0, pages: () => (_request, response) => { response.end(); },
  afterStep: (step) => { if (step === crashAt) process.kill(process.pid, 'SIGKILL'); },
});
await app.ready;
process.send!(app.url);
