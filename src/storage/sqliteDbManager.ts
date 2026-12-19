import {
  CapacitorSQLite,
  SQLiteConnection,
  type SQLiteDBConnection,
} from '@capacitor-community/sqlite';
import {
  SQLITE_DB_NAME,
  SQLITE_SCHEMA_DDL,
  SQLITE_SCHEMA_VERSION,
  WORKSPACE_DATA_VERSION,
} from './sqliteSchema';

class SqliteDbManager {
  private readonly sqlite = new SQLiteConnection(CapacitorSQLite);
  private db: SQLiteDBConnection | null = null;
  private initialized = false;
  private opQueue: Promise<unknown> = Promise.resolve();

  enqueue<T>(fn: (db: SQLiteDBConnection) => Promise<T>): Promise<T> {
    const task = this.opQueue.then(async () => {
      const db = await this.ensureDb();
      return fn(db);
    });
    this.opQueue = task.catch(() => undefined);
    return task;
  }

  private async ensureDb(): Promise<SQLiteDBConnection> {
    if (this.db) {
      const openRes = await this.db.isDBOpen();
      if (openRes.result && this.initialized) {
        return this.db;
      }
    }

    await this.sqlite.checkConnectionsConsistency();
    const hasConn = (await this.sqlite.isConnection(SQLITE_DB_NAME, false)).result;
    const db = hasConn
      ? await this.sqlite.retrieveConnection(SQLITE_DB_NAME, false)
      : await this.sqlite.createConnection(
          SQLITE_DB_NAME,
          false,
          'no-encryption',
          SQLITE_SCHEMA_VERSION,
          false
        );

    const isOpen = (await db.isDBOpen()).result;
    if (!isOpen) {
      await db.open();
    }

    if (!this.initialized) {
      await db.execute('PRAGMA foreign_keys = ON;', false);
      await db.execute(SQLITE_SCHEMA_DDL, true);
      await this.ensureMediaRefsColumns(db);
      await this.seedSchemaMeta(db);
      this.initialized = true;
    }

    this.db = db;
    return db;
  }

  private async ensureMediaRefsColumns(db: SQLiteDBConnection): Promise<void> {
    const infoRes = await db.query('PRAGMA table_info(media_refs)');
    const existingCols = new Set<string>(
      ((infoRes.values || []) as Array<Record<string, unknown>>).map((row) =>
        String(row.name || '').toLowerCase()
      )
    );
    const additions: Array<[string, string]> = [
      ['file_path', 'TEXT'],
      ['storage_dir', 'TEXT'],
      ['updated_at', 'TEXT'],
    ];
    for (const [col, colType] of additions) {
      if (!existingCols.has(col)) {
        await db.execute(`ALTER TABLE media_refs ADD COLUMN ${col} ${colType};`, false);
      }
    }
  }

  private async seedSchemaMeta(db: SQLiteDBConnection): Promise<void> {
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO schema_meta (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ['schema_version', String(SQLITE_SCHEMA_VERSION), now],
      false
    );
    await db.run(
      `INSERT INTO schema_meta (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      ['workspace_version', String(WORKSPACE_DATA_VERSION), now],
      false
    );
  }

  async withTransaction<T>(
    db: SQLiteDBConnection,
    fn: () => Promise<T>
  ): Promise<T> {
    await db.beginTransaction();
    try {
      const result = await fn();
      await db.commitTransaction();
      return result;
    } catch (err) {
      try {
        await db.rollbackTransaction();
      } catch {
        // Ignore rollback failure if transaction already closed
      }
      throw err;
    }
  }
}

export const sqliteDbManager = new SqliteDbManager();
