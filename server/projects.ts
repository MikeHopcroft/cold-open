import * as Y from 'yjs';
import type { Snapshot } from '../core/merge.ts';
import type { Database } from './database.ts';
import { insertEdit, lockDraft } from './drafts.ts';
import { anchored, insertAnnotations, writeVersion } from './versions.ts';

/** Projects, and the people in them. */

export async function createPerson(database: Database, name: string): Promise<string> {
  const { rows: [row] } = await database.pool.query<{ id: string }>('insert into person (name) values ($1) returning id', [name]);
  return row!.id;
}

/** Until people sign in, a name is all that we know of them. */
export async function personNamed(database: Database, name: string): Promise<string> {
  return database.transaction(async (client) => {
    // Otherwise two connections at once could each add the same person.
    await client.query('lock table person in share row exclusive mode');
    const { rows: [row] } = await client.query<{ id: string }>('select id from person where name = $1 order by created_at limit 1', [name]);
    if (row) return row.id;
    const { rows: [added] } = await client.query<{ id: string }>('insert into person (name) values ($1) returning id', [name]);
    return added!.id;
  });
}

/** Every draft, with the name of its project, newest first. */
export async function listProjects(database: Database): Promise<{ readonly draft: string; readonly project: string; readonly createdAt: Date }[]> {
  const { rows } = await database.pool.query<{ draft: string; project: string; createdAt: Date }>(`
    select d.id as draft, p.name as project, d.created_at as "createdAt"
    from draft d join project p on p.id = d.project order by d.created_at desc`);
  return rows;
}

/** A new project with one draft, which starts with a version. */
export async function createProject(
  database: Database, owner: string, name: string, contents: Snapshot,
): Promise<{ readonly project: string; readonly draft: string }> {
  return database.transaction(async (client) => {
    const { rows: [project] } = await client.query<{ id: string }>('insert into project (name) values ($1) returning id', [name]);
    await client.query(`insert into member (project, person, role) values ($1, $2, 'owner')`, [project!.id, owner]);
    const { rows: [draft] } = await client.query<{ id: string }>(
      'insert into draft (project, name, tree) values ($1, $2, $3) returning id', [project!.id, 'Main', JSON.stringify(contents.tree)]);
    // The first text is an edit like any other, so the edits alone are enough to build the draft again.
    const document = new Y.Doc();
    document.transact(() => contents.texts.forEach((words, text) => document.getText(text).insert(0, words)));
    const added = [...contents.texts.values()].reduce((sum, words) => sum + words.length, 0);
    await insertEdit(client, draft!.id, owner, Y.encodeStateAsUpdate(document), { added, deleted: 0 });
    await insertAnnotations(client, draft!.id, contents.annotations.map((annotation) => anchored(document, annotation)));
    await writeVersion(database, client, await lockDraft(database, client, draft!.id), owner, 'created');
    return { project: project!.id, draft: draft!.id };
  });
}
