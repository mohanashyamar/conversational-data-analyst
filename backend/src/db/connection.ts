import fs from 'node:fs';
import Database from 'better-sqlite3';
import { config } from '../config.js';

export class DatabaseUnavailableError extends Error {
  readonly code = 'DATABASE_UNAVAILABLE';

  constructor(message: string) {
    super(message);
    this.name = 'DatabaseUnavailableError';
  }
}

let readOnlyDb: Database.Database | null = null;

export function databaseFileExists(): boolean {
  return fs.existsSync(config.databasePath);
}

/**
 * Application queries always use a read-only connection.
 * Seeding uses a separate writable handle in seed.ts.
 */
export function getReadOnlyDb(): Database.Database {
  if (readOnlyDb) {
    return readOnlyDb;
  }
  if (!databaseFileExists()) {
    throw new DatabaseUnavailableError(
      'The banking database is missing. Run `npm run seed` from the project root.',
    );
  }

  const db = new Database(config.databasePath, {
    readonly: true,
    fileMustExist: true,
  });
  db.pragma('query_only = ON');
  db.pragma('foreign_keys = ON');
  readOnlyDb = db;
  return db;
}

export function closeReadOnlyDb(): void {
  if (readOnlyDb) {
    readOnlyDb.close();
    readOnlyDb = null;
  }
}
