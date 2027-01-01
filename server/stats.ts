import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Database } from './database.ts';

/**
 * A report on what is stored and how long work takes, to judge the rules in
 * policy.ts and whether to go on keeping every edit. It never shows anyone's words,
 * or the names of projects.
 *
 *     DATABASE_URL=... node server/stats.ts
 */

/** Work out the time spent writing from the 5-minute periods in which someone made an edit. The first text was not typed. */
const edits = `
  with written as (
    select e.*, v.reason = 'created' as first from text_edit e left join version v on v.id = e.version
  ), times as (
    select draft, count(distinct (author, floor(extract(epoch from saved_at) / 300))) / 12.0 as hours,
      sum(octet_length(data)) as bytes
    from written where first is not true group by draft
  )
  select w.draft, count(*)::integer as edits, (count(*) filter (where folded))::integer as folded,
    round(sum(octet_length(data)) / 1024.0)::integer as "KB",
    coalesce(round(t.hours, 2), 0)::float as "hours of writing",
    round(t.bytes / 1024.0 / t.hours)::integer as "KB an hour",
    (sum(added) filter (where first is not true))::integer as added, (sum(deleted) filter (where first is not true))::integer as deleted
  from written w left join times t on t.draft = w.draft
  group by w.draft, t.hours, t.bytes order by sum(octet_length(data)) desc limit 20`;

const versions = `
  select reason, count(*)::integer as versions,
    round((percentile_cont(0.5) within group (order by extract(epoch from since) / 60))::numeric, 1)::float as "minutes since the last",
    round(avg(octet_length(texts) + octet_length(annotations)) / 1024.0, 1)::float as "KB of lists"
  from (select *, created_at - lag(created_at) over (partition by draft order by created_at) as since from version) v
  group by reason order by count(*) desc`;

const sizes = `
  select name as "table", round(pg_total_relation_size(name::regclass) / 1024.0)::integer as "KB on disk"
  from unnest(array['text_edit', 'content', 'version', 'draft']) name order by 2 desc`;

const timings = `
  select work, sum(count)::integer as times, round((percentile_cont(0.5) within group (order by median))::numeric, 1)::float as "usual ms",
    round(max(slow)::numeric, 1)::float as "slowest 5%, worst hour", round(max(slowest)::numeric, 1)::float as "slowest ms"
  from timing group by work order by work`;

export type Table = readonly Readonly<Record<string, unknown>>[];

export async function report(database: Database): Promise<Readonly<Record<'edits' | 'versions' | 'sizes' | 'timings', Table>>> {
  const read = async (query: string): Promise<Table> => (await database.pool.query<Record<string, unknown>>(query)).rows;
  return { edits: await read(edits), versions: await read(versions), sizes: await read(sizes), timings: await read(timings) };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { DATABASE_URL } = process.env;
  if (!DATABASE_URL) throw new Error('Set DATABASE_URL to the address of the database.');
  const database = new Database(DATABASE_URL);
  const tables = await report(database);
  for (const [title, table] of [
    ['Edits, for the 20 largest drafts', tables.edits], ['Versions, by why they were saved', tables.versions],
    ['Storage', tables.sizes], ['How long work takes', tables.timings],
  ] as const) {
    console.log(`\n${title}`);
    if (table.length) console.table(table);
    else console.log('Nothing yet.');
  }
  await database.close();
}
