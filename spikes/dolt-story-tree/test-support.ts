import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConnection } from 'mysql2/promise';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { withDolt } from './runtime.ts';
import { commitStory, readStory, seedStory } from './story.ts';
import type { StoryNode } from './story.ts';

interface StoryFixture {
  db: Connection;
  initial: StoryNode[];
  initialHash: string;
  openSession: (branch: string) => Promise<Connection>;
}

export async function withStory(run: (fixture: StoryFixture) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-dolt-story-test-'));
  try {
    await withDolt(directory, async (db) => {
      await db.query('CREATE DATABASE story');
      await db.query('USE story');
      await seedStory(db);
      const initialHash = await commitStory(db, 'Seed story for integration test');
      const initial = await readStory(db);
      const [ports] = await db.query<(RowDataPacket & { port: number })[]>(
        'SELECT @@port AS port',
      );
      assert(ports[0]);
      const port = ports[0].port;
      const sessions: Connection[] = [];
      const openSession = async (branch: string): Promise<Connection> => {
        const session = await createConnection({
          host: '127.0.0.1', port, user: 'root', password: '',
          database: `story/${branch}`,
          connectTimeout: 3_000,
        });
        sessions.push(session);
        return session;
      };
      try {
        await run({ db, initial, initialHash, openSession });
      } finally {
        for (const session of sessions) session.destroy();
      }
    });
  } finally {
    await rm(directory, { recursive: true });
  }
}
