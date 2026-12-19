import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import type {
  BusinessProfile,
  CampaignDraft,
  ImportJobRecord,
  ProductRecord,
  ResultEntry,
  TrendObservation,
  WorkspaceData,
} from '../types/trendpilot';
import { createDefaultWorkspace } from './localDb';

export type MigrationSource =
  | 'indexeddb'
  | 'localstorage_mirror'
  | 'localstorage_legacy'
  | 'json_restore';

export interface WorkspaceEntityCounts {
  products: number;
  verifiedPoints: number;
  importJobs: number;
  trends: number;
  campaigns: number;
  results: number;
  mediaRefs: number;
}

export interface SqliteWorkspaceWriter {
  clearWorkspaceTables(db: SQLiteDBConnection): Promise<void>;
  upsertBusiness(db: SQLiteDBConnection, profile: BusinessProfile): Promise<void>;
  upsertProduct(db: SQLiteDBConnection, product: ProductRecord): Promise<void>;
  upsertImportJob(db: SQLiteDBConnection, job: ImportJobRecord): Promise<void>;
  upsertTrend(db: SQLiteDBConnection, trend: TrendObservation): Promise<void>;
  upsertCampaign(db: SQLiteDBConnection, campaign: CampaignDraft): Promise<void>;
  upsertResult(db: SQLiteDBConnection, entry: ResultEntry): Promise<void>;
}

const META_COMPLETED_KEY = 'workspace_migration_completed';
const META_SOURCE_KEY = 'workspace_migration_source';
const META_AT_KEY = 'workspace_migration_at';
const META_COUNTS_KEY = 'workspace_migration_counts';

function dedupeById<T extends { id: number }>(items: T[]): T[] {
  const seen = new Set<number>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export function prepareNormalizedWorkspaceForMigration(
  data: WorkspaceData
): WorkspaceData {
  return {
    version: data.version || 3,
    business: data.business,
    products: dedupeById(data.products),
    importJobs: dedupeById(data.importJobs).slice(0, 20),
    trends: dedupeById(data.trends),
    campaigns: dedupeById(data.campaigns),
    results: dedupeById(data.results),
  };
}

export function hasMeaningfulWorkspaceData(data: WorkspaceData): boolean {
  if (
    data.products.length > 0 ||
    data.importJobs.length > 0 ||
    data.trends.length > 0 ||
    data.campaigns.length > 0 ||
    data.results.length > 0
  ) {
    return true;
  }

  const defaults = createDefaultWorkspace().business;
  return (
    data.business.name.trim() !== defaults.name ||
    data.business.url.trim() !== defaults.url ||
    Boolean(data.business.affiliateUrl?.trim()) ||
    Boolean(data.business.affiliateParam?.trim()) ||
    Boolean(data.business.audience?.trim()) ||
    data.business.category !== defaults.category ||
    data.business.market !== defaults.market
  );
}

async function queryCount(
  db: SQLiteDBConnection,
  table: string
): Promise<number> {
  const res = await db.query(`SELECT COUNT(*) AS cnt FROM ${table}`);
  const raw = res.values?.[0]?.cnt;
  return Number(raw) || 0;
}

export async function hasCompletedWorkspaceMigration(
  db: SQLiteDBConnection
): Promise<boolean> {
  const res = await db.query(
    'SELECT value FROM schema_meta WHERE key = ?',
    [META_COMPLETED_KEY]
  );
  return res.values?.[0]?.value === 'true';
}

export async function sqliteHasExistingUserData(
  db: SQLiteDBConnection
): Promise<boolean> {
  const counts = await Promise.all([
    queryCount(db, 'products'),
    queryCount(db, 'import_jobs'),
    queryCount(db, 'trends'),
    queryCount(db, 'campaigns'),
    queryCount(db, 'results'),
  ]);
  return counts.some((cnt) => cnt > 0);
}

export function computeExpectedCounts(
  prepared: WorkspaceData
): WorkspaceEntityCounts {
  const mediaIds = new Set<string>();
  let verifiedPoints = 0;

  for (const p of prepared.products) {
    if (p.media?.mediaId) mediaIds.add(p.media.mediaId);
    if (Array.isArray(p.verifiedPoints)) {
      verifiedPoints += p.verifiedPoints.filter(Boolean).length;
    }
  }
  for (const c of prepared.campaigns) {
    if (c.media?.mediaId) mediaIds.add(c.media.mediaId);
  }

  return {
    products: prepared.products.length,
    verifiedPoints,
    importJobs: prepared.importJobs.length,
    trends: prepared.trends.length,
    campaigns: prepared.campaigns.length,
    results: prepared.results.length,
    mediaRefs: mediaIds.size,
  };
}

export async function verifyMigratedCounts(
  db: SQLiteDBConnection,
  expected: WorkspaceEntityCounts
): Promise<void> {
  const businessCount = await queryCount(db, 'business_profile');
  if (businessCount !== 1) {
    throw new Error(
      `Migration verification failed: expected 1 business profile, found ${businessCount}.`
    );
  }

  const actual: WorkspaceEntityCounts = {
    products: await queryCount(db, 'products'),
    verifiedPoints: await queryCount(db, 'product_verified_points'),
    importJobs: await queryCount(db, 'import_jobs'),
    trends: await queryCount(db, 'trends'),
    campaigns: await queryCount(db, 'campaigns'),
    results: await queryCount(db, 'results'),
    mediaRefs: await queryCount(db, 'media_refs'),
  };

  const mismatches: string[] = [];
  if (actual.products !== expected.products) {
    mismatches.push(`products (${actual.products}/${expected.products})`);
  }
  if (actual.verifiedPoints !== expected.verifiedPoints) {
    mismatches.push(
      `verified points (${actual.verifiedPoints}/${expected.verifiedPoints})`
    );
  }
  if (actual.importJobs !== expected.importJobs) {
    mismatches.push(`import jobs (${actual.importJobs}/${expected.importJobs})`);
  }
  if (actual.trends !== expected.trends) {
    mismatches.push(`trends (${actual.trends}/${expected.trends})`);
  }
  if (actual.campaigns !== expected.campaigns) {
    mismatches.push(`campaigns (${actual.campaigns}/${expected.campaigns})`);
  }
  if (actual.results !== expected.results) {
    mismatches.push(`results (${actual.results}/${expected.results})`);
  }
  if (actual.mediaRefs !== expected.mediaRefs) {
    mismatches.push(`media refs (${actual.mediaRefs}/${expected.mediaRefs})`);
  }

  if (mismatches.length > 0) {
    throw new Error(
      `Migration count verification failed for ${mismatches.join(', ')}. Rolled back without partial writes.`
    );
  }
}

async function markMigrationCompleted(
  db: SQLiteDBConnection,
  source: MigrationSource,
  counts: WorkspaceEntityCounts
): Promise<void> {
  const now = new Date().toISOString();
  const entries: Array<[string, string]> = [
    [META_COMPLETED_KEY, 'true'],
    [META_SOURCE_KEY, source],
    [META_AT_KEY, now],
    [META_COUNTS_KEY, JSON.stringify(counts)],
  ];

  for (const [key, value] of entries) {
    await db.run(
      `INSERT INTO schema_meta (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, value, now],
      false
    );
  }
}

export async function runAtomicWorkspaceMigration(
  db: SQLiteDBConnection,
  data: WorkspaceData,
  source: MigrationSource,
  writer: SqliteWorkspaceWriter
): Promise<{
  prepared: WorkspaceData;
  counts: WorkspaceEntityCounts;
}> {
  const prepared = prepareNormalizedWorkspaceForMigration(data);
  const expected = computeExpectedCounts(prepared);

  await db.beginTransaction();
  try {
    await writer.clearWorkspaceTables(db);
    await writer.upsertBusiness(db, prepared.business);

    for (const product of prepared.products) {
      await writer.upsertProduct(db, product);
    }
    for (const job of prepared.importJobs) {
      await writer.upsertImportJob(db, job);
    }
    for (const trend of prepared.trends) {
      await writer.upsertTrend(db, trend);
    }
    for (const campaign of prepared.campaigns) {
      await writer.upsertCampaign(db, campaign);
    }
    for (const entry of prepared.results) {
      await writer.upsertResult(db, entry);
    }

    await verifyMigratedCounts(db, expected);
    await markMigrationCompleted(db, source, expected);
    await db.commitTransaction();

    return { prepared, counts: expected };
  } catch (err) {
    try {
      await db.rollbackTransaction();
    } catch {
      // Ignore rollback error if transaction is already closed
    }
    throw err;
  }
}
