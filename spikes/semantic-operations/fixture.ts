import type { Connection } from 'mysql2/promise';
import { commitStory } from '../dolt-story-tree/story.ts';
import { seedStory } from '../hydrate-immer-persist/fixture.ts';

export { ids } from '../hydrate-immer-persist/fixture.ts';

export async function seed(db: Connection): Promise<void> {
  await seedStory(db);
  await db.query(`CREATE TABLE edit_turn (
    singleton TINYINT PRIMARY KEY,
    turn_id CHAR(36) NOT NULL,
    database_name VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
    branch_name VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
    owner VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
    version CHAR(36) NOT NULL,
    status VARCHAR(16) NOT NULL,
    base_head CHAR(32) NOT NULL,
    save_parent CHAR(32) NULL,
    save_message TEXT NULL,
    CHECK (singleton = 1),
    CHECK (status IN ('open', 'sealed', 'abandoned')),
    CHECK ((status = 'sealed' AND save_parent IS NOT NULL AND save_message IS NOT NULL)
      OR (status <> 'sealed' AND save_parent IS NULL AND save_message IS NULL))
  )`);
  await commitStory(db, 'Initialize semantic editing metadata');
}
