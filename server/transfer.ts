import { realpathSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { loadProject, projectFiles } from '../core/files.ts';
import { assertValidProject, ProjectError } from '../core/project.ts';
import { Database } from './database.ts';
import { fromModel, toModel } from './model.ts';
import type { FromModel } from './model.ts';
import { createProject, listProjects, personNamed } from './projects.ts';
import { createVersion, readVersion } from './versions.ts';

/** Projects as folders, in the layout that core/files.ts describes. */

/** Makes a new project from a folder. It never changes one that exists. */
export async function importProject(
  database: Database, folder: string, name: string, owner: string,
): Promise<{ readonly project: string; readonly draft: string; readonly lost: FromModel['lost'] }> {
  const model = await loadProject(fs, resolve(folder));
  assertValidProject(model);
  const { contents, lost } = fromModel(model, owner);
  return { ...await createProject(database, owner, name, contents), lost };
}

/** Writes one version to a folder, which must be new or empty. Without a version, it saves the draft as it is now. */
export async function exportProject(database: Database, draft: string, folder: string, version?: string): Promise<string> {
  const directory = resolve(folder);
  const present = await fs.readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  if (present.length) throw new Error(`${folder} is not empty.`);
  const id = version ?? await createVersion(database, draft, null, 'exporting');
  const model = toModel(await readVersion(database.pool, draft, id));
  assertValidProject(model);
  // project.json is last, so that a folder that was not finished cannot be imported.
  const files = [...projectFiles(model)].sort(([a], [b]) => Number(a === 'project.json') - Number(b === 'project.json'));
  for (const [path, text] of files) {
    await fs.mkdir(dirname(join(directory, path)), { recursive: true });
    await fs.writeFile(join(directory, path), text, { flag: 'wx' });
  }
  return id;
}

const usage = `Usage, with DATABASE_URL set to the address of the database:

  node server/transfer.ts list
  node server/transfer.ts import <folder> --owner <name> [--name <project name>]
  node server/transfer.ts export <draft ID> <new folder> [--version <version ID>]

Import makes a new project. The owner is a person's name, and is added if new.
Export writes the draft as it is now, or an earlier version.`;

async function main(): Promise<void> {
  const { values, positionals: [command, ...rest] } = parseArgs({
    allowPositionals: true,
    options: { owner: { type: 'string' }, name: { type: 'string' }, version: { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  const [first, second] = rest;
  const understood = (command === 'list' && !rest.length) || (command === 'import' && rest.length === 1 && values.owner)
    || (command === 'export' && rest.length === 2);
  if (values.help || !understood) {
    console.log(usage);
    if (!values.help) process.exitCode = 1;
    return;
  }
  const { DATABASE_URL } = process.env;
  if (!DATABASE_URL) throw new Error('Set DATABASE_URL to the address of the database.');
  const database = new Database(DATABASE_URL);
  try {
    await database.migrate();
    if (command === 'list') {
      const projects = await listProjects(database);
      for (const { project, draft, createdAt } of projects) console.log(`${draft}  ${createdAt.toISOString().slice(0, 10)}  ${project}`);
      if (!projects.length) console.log('There are no projects.');
    } else if (command === 'import') {
      const name = values.name ?? basename(resolve(first!));
      const { draft, lost } = await importProject(database, first!, name, await personNamed(database, values.owner!));
      console.log(`Imported "${name}" as draft ${draft}.`);
      if (lost.length) console.log(`\nThese notes were left out, because the text they were on is gone:`);
      for (const { note, quote, path } of lost) console.log(`\n- ${path}, on "${quote}":\n  ${note}`);
    } else {
      const version = await exportProject(database, first!, second!, values.version);
      console.log(`Exported version ${version} to ${second}.`);
    }
  } finally {
    await database.close();
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    const issues = error instanceof ProjectError ? error.details.issues : undefined;
    if (Array.isArray(issues)) for (const { address, message } of issues) console.error(`- ${address || 'project'}: ${message}`);
    process.exitCode = 1;
  });
}
