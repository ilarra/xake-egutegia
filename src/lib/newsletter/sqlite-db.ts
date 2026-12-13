import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { NEWSLETTER_SCHEMA_SQL } from './schema';
import type {
  D1LikeDatabase,
  D1LikePreparedStatement,
  D1LikeQueryResult,
  D1LikeRunResult,
} from './types';

export interface SqliteDbHandle {
  db: D1LikeDatabase;
  raw: DatabaseSync;
  close(): void;
}

export function openSqliteDatabase(filePath: string): SqliteDbHandle {
  if (filePath !== ':memory:') {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }
  const raw = new DatabaseSync(filePath);
  if (filePath !== ':memory:') {
    raw.exec('PRAGMA journal_mode = WAL;');
  }
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec('PRAGMA busy_timeout = 5000;');
  raw.exec(NEWSLETTER_SCHEMA_SQL);

  const cols = raw.prepare('PRAGMA table_info(subscribers)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'send_day')) {
    raw.exec('ALTER TABLE subscribers ADD COLUMN send_day INTEGER NOT NULL DEFAULT 3;');
  }
  raw.exec('CREATE INDEX IF NOT EXISTS idx_subscribers_status_send_day ON subscribers(status, send_day);');

  const pubCols = raw.prepare('PRAGMA table_info(community_publish_log)').all() as Array<{ name: string }>;
  if (!pubCols.some((c) => c.name === 'included_slugs_json')) {
    raw.exec('ALTER TABLE community_publish_log ADD COLUMN included_slugs_json TEXT;');
    raw.exec('UPDATE community_channels SET lookahead_days = 21 WHERE lookahead_days IN (35, 42);');
  }

  const db: D1LikeDatabase = {
    prepare(sql: string): D1LikePreparedStatement {
      let bound: SQLInputValue[] = [];
      const stmt: D1LikePreparedStatement = {
        bind(...values: unknown[]) {
          bound = values.map((v) => (v === undefined ? null : (v as SQLInputValue)));
          return stmt;
        },
        async first<T = Record<string, unknown>>(): Promise<T | null> {
          const prepared = raw.prepare(sql);
          const row = prepared.get(...bound);
          return row ? (row as T) : null;
        },
        async all<T = Record<string, unknown>>(): Promise<D1LikeQueryResult<T>> {
          const prepared = raw.prepare(sql);
          const rows = prepared.all(...bound);
          return { results: rows as T[], success: true };
        },
        async run(): Promise<D1LikeRunResult> {
          const prepared = raw.prepare(sql);
          const info = prepared.run(...bound);
          return {
            success: true,
            meta: {
              changes: Number(info.changes),
              last_row_id: Number(info.lastInsertRowid),
            },
          };
        },
      };
      return stmt;
    },

    async batch(statements: D1LikePreparedStatement[]): Promise<D1LikeRunResult[]> {
      raw.exec('BEGIN');
      try {
        const results: D1LikeRunResult[] = [];
        for (const stmt of statements) {
          results.push(await stmt.run());
        }
        raw.exec('COMMIT');
        return results;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    },
  };

  return {
    db,
    raw,
    close() {
      raw.close();
    },
  };
}
