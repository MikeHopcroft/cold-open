import pg from 'pg';

/** Stores a draft's text edits, one row for each save. */

export interface StoredEdit {
  readonly author: string;
  readonly savedAt: Date;
  readonly data: Uint8Array;
}

export class EditStore {
  readonly #pool: pg.Pool;

  constructor(url: string) {
    this.#pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 2000, query_timeout: 5000 });
    // An idle connection that drops must not end the process; the next query reports the problem.
    this.#pool.on('error', () => undefined);
  }

  async createTables(): Promise<void> {
    await this.#pool.query(`
      create table if not exists text_edit (
        id bigint generated always as identity primary key,
        draft text not null,
        author text not null,
        saved_at timestamptz not null default now(),
        data bytea not null
      )`);
    await this.#pool.query('create index if not exists text_edit_draft on text_edit (draft, id)');
  }

  /** Resolves only after the edit is committed. */
  async save(draft: string, author: string, data: Uint8Array): Promise<void> {
    await this.#pool.query('insert into text_edit (draft, author, data) values ($1, $2, $3)', [draft, author, Buffer.from(data)]);
  }

  async load(draft: string): Promise<StoredEdit[]> {
    const { rows } = await this.#pool.query<{ author: string; saved_at: Date; data: Buffer }>(
      'select author, saved_at, data from text_edit where draft = $1 order by id', [draft]);
    return rows.map((row) => ({ author: row.author, savedAt: row.saved_at, data: new Uint8Array(row.data) }));
  }

  async close(): Promise<void> {
    await this.#pool.end();
  }
}
