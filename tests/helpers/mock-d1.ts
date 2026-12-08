import { openSqliteDatabase, type SqliteDbHandle } from '../../src/lib/newsletter/sqlite-db';

export type MockD1Handle = SqliteDbHandle;

export function createMockD1(): MockD1Handle {
  return openSqliteDatabase(':memory:');
}
