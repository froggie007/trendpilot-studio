import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import type {
  BusinessProfile,
  CampaignDraft,
  CampaignMediaRef,
  ImportJobRecord,
  ProductRecord,
  ResultEntry,
  TrendObservation,
  WorkspaceData,
} from '../types/trendpilot';
import {
  createDefaultWorkspace,
  readExistingBrowserWorkspace,
  validateImportedWorkspaceJson,
} from './localDb';
import { sqliteDbManager } from './sqliteDbManager';
import {
  hasCompletedWorkspaceMigration,
  hasMeaningfulWorkspaceData,
  runAtomicWorkspaceMigration,
  sqliteHasExistingUserData,
  type SqliteWorkspaceWriter,
} from './sqliteMigration';
import { WORKSPACE_DATA_VERSION } from './sqliteSchema';
import type {
  LoadWorkspaceResult,
  StorageEngine,
  WorkspaceMigrationSummary,
  WorkspaceRepository,
} from './workspaceRepository';

function parseJsonStringArray(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function parseOptionalJsonStringArray(raw: unknown): string[] | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  return parseJsonStringArray(raw);
}

function rowToMediaRef(row: Record<string, unknown>): CampaignMediaRef | undefined {
  const mediaId = row.m_media_id ? String(row.m_media_id).trim() : '';
  if (!mediaId) return undefined;
  return {
    mediaId,
    kind:
      row.m_kind === 'video'
        ? 'video'
        : row.m_kind === 'file'
          ? 'file'
          : 'image',
    fileName: String(row.m_file_name || 'media'),
    mimeType: String(row.m_mime_type || 'application/octet-stream'),
    sizeBytes: Number(row.m_size_bytes) || 0,
    source: row.m_source === 'generated' ? 'generated' : 'upload',
    aspectRatio: row.m_aspect_ratio ? String(row.m_aspect_ratio) : undefined,
    nativePath: row.m_file_path ? String(row.m_file_path) : undefined,
  };
}

export class SqliteWorkspaceRepository implements WorkspaceRepository {

  private async upsertMediaRef(
    db: SQLiteDBConnection,
    media?: CampaignMediaRef
  ): Promise<void> {
    if (!media?.mediaId) return;
    const now = new Date().toISOString();
    const filePath = media.nativePath?.trim() || null;
    const storageDir = filePath ? 'DATA' : null;
    await db.run(
      `INSERT INTO media_refs (
         media_id, kind, file_name, mime_type, size_bytes, source, aspect_ratio,
         file_path, storage_dir, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(media_id) DO UPDATE SET
         kind = excluded.kind,
         file_name = excluded.file_name,
         mime_type = excluded.mime_type,
         size_bytes = excluded.size_bytes,
         source = excluded.source,
         aspect_ratio = excluded.aspect_ratio,
         file_path = COALESCE(excluded.file_path, media_refs.file_path),
         storage_dir = COALESCE(excluded.storage_dir, media_refs.storage_dir),
         updated_at = excluded.updated_at`,
      [
        media.mediaId,
        media.kind,
        media.fileName,
        media.mimeType,
        Number(media.sizeBytes) || 0,
        media.source,
        media.aspectRatio ?? null,
        filePath,
        storageDir,
        now,
      ],
      false
    );
  }

  private async pruneOrphanedMediaRef(
    db: SQLiteDBConnection,
    mediaId?: string | null
  ): Promise<void> {
    if (!mediaId) return;
    await db.run(
      `DELETE FROM media_refs
       WHERE media_id = ?
         AND NOT EXISTS (SELECT 1 FROM products WHERE media_id = ?)
         AND NOT EXISTS (SELECT 1 FROM campaigns WHERE media_id = ?)`,
      [mediaId, mediaId, mediaId],
      false
    );
  }

  private async upsertBusinessRow(
    db: SQLiteDBConnection,
    profile: BusinessProfile
  ): Promise<void> {
    const updatedAt = profile.updatedAt || new Date().toISOString();
    await db.run(
      `INSERT INTO business_profile (
         id, name, url, affiliate_url, affiliate_param, category, market, audience, updated_at
       ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         url = excluded.url,
         affiliate_url = excluded.affiliate_url,
         affiliate_param = excluded.affiliate_param,
         category = excluded.category,
         market = excluded.market,
         audience = excluded.audience,
         updated_at = excluded.updated_at`,
      [
        profile.name,
        profile.url,
        profile.affiliateUrl || '',
        profile.affiliateParam || '',
        profile.category,
        profile.market,
        profile.audience || '',
        updatedAt,
      ],
      false
    );
  }

  private async upsertProductRow(
    db: SQLiteDBConnection,
    product: ProductRecord
  ): Promise<void> {
    const existingRes = await db.query(
      'SELECT media_id FROM products WHERE id = ?',
      [product.id]
    );
    const oldMediaId = existingRes.values?.[0]?.media_id
      ? String(existingRes.values[0].media_id)
      : null;

    await this.upsertMediaRef(db, product.media);

    await db.run(
      `INSERT INTO products (
         id, name, url, image_url, media_id, price, currency, sku, type, facts, limits,
         required_disclaimers, audience_notes, source_type, source_fingerprint,
         source_origin, approved_for_marketing, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         url = excluded.url,
         image_url = excluded.image_url,
         media_id = excluded.media_id,
         price = excluded.price,
         currency = excluded.currency,
         sku = excluded.sku,
         type = excluded.type,
         facts = excluded.facts,
         limits = excluded.limits,
         required_disclaimers = excluded.required_disclaimers,
         audience_notes = excluded.audience_notes,
         source_type = excluded.source_type,
         source_fingerprint = excluded.source_fingerprint,
         source_origin = excluded.source_origin,
         approved_for_marketing = excluded.approved_for_marketing,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at`,
      [
        product.id,
        product.name,
        product.url || '',
        product.imageUrl ?? null,
        product.media?.mediaId ?? null,
        product.price || '',
        product.currency || '',
        product.sku || '',
        product.type || 'Product',
        product.facts || '',
        product.limits || '',
        product.requiredDisclaimers || '',
        product.audienceNotes || '',
        product.sourceType,
        product.sourceFingerprint ?? null,
        product.sourceOrigin ?? null,
        product.approvedForMarketing ? 1 : 0,
        product.createdAt,
        product.updatedAt,
      ],
      false
    );

    await db.run(
      'DELETE FROM product_verified_points WHERE product_id = ?',
      [product.id],
      false
    );

    const points = Array.isArray(product.verifiedPoints)
      ? product.verifiedPoints.filter(Boolean)
      : [];
    for (let i = 0; i < points.length; i++) {
      await db.run(
        `INSERT INTO product_verified_points (product_id, position, point_text)
         VALUES (?, ?, ?)`,
        [product.id, i, points[i]],
        false
      );
    }

    if (oldMediaId && oldMediaId !== product.media?.mediaId) {
      await this.pruneOrphanedMediaRef(db, oldMediaId);
    }
  }

  private async upsertImportJobRow(
    db: SQLiteDBConnection,
    job: ImportJobRecord
  ): Promise<void> {
    await db.run(
      `INSERT INTO import_jobs (
         id, origin, start_url, scanned_at, robots_status, sitemap_urls_found,
         pages_scanned, candidates_found, new_count, changed_count, missing_count, imported_count
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         origin = excluded.origin,
         start_url = excluded.start_url,
         scanned_at = excluded.scanned_at,
         robots_status = excluded.robots_status,
         sitemap_urls_found = excluded.sitemap_urls_found,
         pages_scanned = excluded.pages_scanned,
         candidates_found = excluded.candidates_found,
         new_count = excluded.new_count,
         changed_count = excluded.changed_count,
         missing_count = excluded.missing_count,
         imported_count = excluded.imported_count`,
      [
        job.id,
        job.origin,
        job.startUrl,
        job.scannedAt,
        job.robotsStatus,
        Number(job.sitemapUrlsFound) || 0,
        Number(job.pagesScanned) || 0,
        Number(job.candidatesFound) || 0,
        Number(job.newCount) || 0,
        Number(job.changedCount) || 0,
        Number(job.missingCount) || 0,
        Number(job.importedCount) || 0,
      ],
      false
    );
  }

  private async upsertTrendRow(
    db: SQLiteDBConnection,
    trend: TrendObservation
  ): Promise<void> {
    await db.run(
      `INSERT INTO trends (
         id, name, url, market, fit, observation_type, suggested_format,
         product_id, product_name, source_date
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         url = excluded.url,
         market = excluded.market,
         fit = excluded.fit,
         observation_type = excluded.observation_type,
         suggested_format = excluded.suggested_format,
         product_id = excluded.product_id,
         product_name = excluded.product_name,
         source_date = excluded.source_date`,
      [
        trend.id,
        trend.name,
        trend.url || '',
        trend.market || 'Global',
        trend.fit || '',
        trend.observationType || 'trend',
        trend.suggestedFormat ?? null,
        trend.productId ?? null,
        trend.productName ?? null,
        trend.sourceDate,
      ],
      false
    );
  }

  private async upsertCampaignRow(
    db: SQLiteDBConnection,
    campaign: CampaignDraft
  ): Promise<void> {
    const existingRes = await db.query(
      'SELECT media_id FROM campaigns WHERE id = ?',
      [campaign.id]
    );
    const oldMediaId = existingRes.values?.[0]?.media_id
      ? String(existingRes.values[0].media_id)
      : null;

    await this.upsertMediaRef(db, campaign.media);

    await db.run(
      `INSERT INTO campaigns (
         id, brand, product, product_id, goal, format, hook, script, caption, hashtags,
         status, created, facts, insight, cta, destination_url, platform, scheduled_for,
         tracked_link_code, tracked_short_url, claim_notices_json, generation_mode,
         concept_summary, facts_used_json, agent_notes_json, media_id
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         brand = excluded.brand,
         product = excluded.product,
         product_id = excluded.product_id,
         goal = excluded.goal,
         format = excluded.format,
         hook = excluded.hook,
         script = excluded.script,
         caption = excluded.caption,
         hashtags = excluded.hashtags,
         status = excluded.status,
         created = excluded.created,
         facts = excluded.facts,
         insight = excluded.insight,
         cta = excluded.cta,
         destination_url = excluded.destination_url,
         platform = excluded.platform,
         scheduled_for = excluded.scheduled_for,
         tracked_link_code = excluded.tracked_link_code,
         tracked_short_url = excluded.tracked_short_url,
         claim_notices_json = excluded.claim_notices_json,
         generation_mode = excluded.generation_mode,
         concept_summary = excluded.concept_summary,
         facts_used_json = excluded.facts_used_json,
         agent_notes_json = excluded.agent_notes_json,
         media_id = excluded.media_id`,
      [
        campaign.id,
        campaign.brand,
        campaign.product,
        campaign.productId ?? null,
        campaign.goal,
        campaign.format,
        campaign.hook || '',
        campaign.script || '',
        campaign.caption || '',
        campaign.hashtags || '',
        campaign.status,
        campaign.created,
        campaign.facts || '',
        campaign.insight || '',
        campaign.cta || '',
        campaign.destinationUrl ?? null,
        campaign.platform ?? null,
        campaign.scheduledFor ?? null,
        campaign.trackedLinkCode ?? null,
        campaign.trackedShortUrl ?? null,
        JSON.stringify(campaign.claimNotices || []),
        campaign.generationMode ?? null,
        campaign.conceptSummary ?? null,
        campaign.factsUsed ? JSON.stringify(campaign.factsUsed) : null,
        campaign.agentNotes ? JSON.stringify(campaign.agentNotes) : null,
        campaign.media?.mediaId ?? null,
      ],
      false
    );

    if (oldMediaId && oldMediaId !== campaign.media?.mediaId) {
      await this.pruneOrphanedMediaRef(db, oldMediaId);
    }
  }

  private async upsertResultRow(
    db: SQLiteDBConnection,
    entry: ResultEntry
  ): Promise<void> {
    await db.run(
      `INSERT INTO results (
         id, name, url, campaign_id, product_id, product_name, format, goal,
         views, likes, comments, shares, clicks, conversions, outcome_rating,
         key_takeaway, date, notes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         url = excluded.url,
         campaign_id = excluded.campaign_id,
         product_id = excluded.product_id,
         product_name = excluded.product_name,
         format = excluded.format,
         goal = excluded.goal,
         views = excluded.views,
         likes = excluded.likes,
         comments = excluded.comments,
         shares = excluded.shares,
         clicks = excluded.clicks,
         conversions = excluded.conversions,
         outcome_rating = excluded.outcome_rating,
         key_takeaway = excluded.key_takeaway,
         date = excluded.date,
         notes = excluded.notes`,
      [
        entry.id,
        entry.name,
        entry.url || '',
        entry.campaignId ?? null,
        entry.productId ?? null,
        entry.productName ?? null,
        entry.format ?? null,
        entry.goal ?? null,
        Number(entry.views) || 0,
        Number(entry.likes) || 0,
        Number(entry.comments) || 0,
        Number(entry.shares) || 0,
        entry.clicks !== undefined ? Math.max(0, Number(entry.clicks) || 0) : null,
        entry.conversions !== undefined ? Math.max(0, Number(entry.conversions) || 0) : null,
        entry.outcomeRating ?? null,
        entry.keyTakeaway ?? null,
        entry.date,
        entry.notes ?? null,
      ],
      false
    );
  }

  private async clearWorkspaceTables(db: SQLiteDBConnection): Promise<void> {
    await db.run('DELETE FROM product_verified_points', [], false);
    await db.run('DELETE FROM products', [], false);
    await db.run('DELETE FROM import_jobs', [], false);
    await db.run('DELETE FROM trends', [], false);
    await db.run('DELETE FROM campaigns', [], false);
    await db.run('DELETE FROM results', [], false);
    await db.run('DELETE FROM media_refs', [], false);
  }

  private getWriter(): SqliteWorkspaceWriter {
    return {
      clearWorkspaceTables: (db) => this.clearWorkspaceTables(db),
      upsertBusiness: (db, profile) => this.upsertBusinessRow(db, profile),
      upsertProduct: (db, product) => this.upsertProductRow(db, product),
      upsertImportJob: (db, job) => this.upsertImportJobRow(db, job),
      upsertTrend: (db, trend) => this.upsertTrendRow(db, trend),
      upsertCampaign: (db, campaign) => this.upsertCampaignRow(db, campaign),
      upsertResult: (db, entry) => this.upsertResultRow(db, entry),
    };
  }

  loadWorkspace(): Promise<LoadWorkspaceResult> {
    return sqliteDbManager.enqueue(async (db) => {
      const defaults = createDefaultWorkspace();

      let migratedFromLegacy = false;
      const alreadyMigrated = await hasCompletedWorkspaceMigration(db);
      if (!alreadyMigrated) {
        const hasExistingData = await sqliteHasExistingUserData(db);
        if (!hasExistingData) {
          const browserBackup = await readExistingBrowserWorkspace();
          if (browserBackup && hasMeaningfulWorkspaceData(browserBackup.data)) {
            await runAtomicWorkspaceMigration(
              db,
              browserBackup.data,
              browserBackup.source,
              this.getWriter()
            );
            migratedFromLegacy = true;
          }
        }
      }

      const bizRes = await db.query(
        'SELECT * FROM business_profile WHERE id = 1'
      );
      let business: BusinessProfile = defaults.business;
      const bizRow = bizRes.values?.[0] as Record<string, unknown> | undefined;
      if (!bizRow) {
        await this.upsertBusinessRow(db, defaults.business);
      } else {
        business = {
          name: String(bizRow.name || defaults.business.name),
          url: String(bizRow.url || defaults.business.url),
          affiliateUrl: String(bizRow.affiliate_url || ''),
          affiliateParam: String(bizRow.affiliate_param || ''),
          category: String(bizRow.category || defaults.business.category),
          market: String(bizRow.market || defaults.business.market),
          audience: String(bizRow.audience || ''),
          updatedAt: String(bizRow.updated_at || defaults.business.updatedAt),
        };
      }

      const pointsRes = await db.query(
        'SELECT product_id, point_text FROM product_verified_points ORDER BY product_id ASC, position ASC'
      );
      const pointsMap = new Map<number, string[]>();
      for (const row of (pointsRes.values || []) as Array<Record<string, unknown>>) {
        const pid = Number(row.product_id);
        const list = pointsMap.get(pid) || [];
        list.push(String(row.point_text || ''));
        pointsMap.set(pid, list);
      }

      const productsRes = await db.query(
        `SELECT p.*,
                m.media_id AS m_media_id,
                m.kind AS m_kind,
                m.file_name AS m_file_name,
                m.mime_type AS m_mime_type,
                m.size_bytes AS m_size_bytes,
                m.source AS m_source,
                m.aspect_ratio AS m_aspect_ratio,
                m.file_path AS m_file_path
         FROM products p
         LEFT JOIN media_refs m ON p.media_id = m.media_id
         ORDER BY p.id DESC`
      );
      const products: ProductRecord[] = ((productsRes.values || []) as Array<Record<string, unknown>>).map(
        (row) => {
          const id = Number(row.id);
          return {
            id,
            name: String(row.name || 'Untitled product'),
            url: String(row.url || ''),
            imageUrl: row.image_url ? String(row.image_url) : undefined,
            media: rowToMediaRef(row),
            price: String(row.price || ''),
            currency: String(row.currency || ''),
            sku: String(row.sku || ''),
            type: String(row.type || 'Product'),
            facts: String(row.facts || ''),
            verifiedPoints: pointsMap.get(id) || [],
            limits: String(row.limits || ''),
            requiredDisclaimers: String(row.required_disclaimers || ''),
            audienceNotes: String(row.audience_notes || ''),
            sourceType: row.source_type === 'website_import' ? 'website_import' : 'manual',
            sourceFingerprint: row.source_fingerprint ? String(row.source_fingerprint) : undefined,
            sourceOrigin: row.source_origin ? String(row.source_origin) : undefined,
            approvedForMarketing: Boolean(Number(row.approved_for_marketing)),
            createdAt: String(row.created_at || ''),
            updatedAt: String(row.updated_at || ''),
          };
        }
      );

      const jobsRes = await db.query(
        'SELECT * FROM import_jobs ORDER BY id DESC LIMIT 20'
      );
      const importJobs: ImportJobRecord[] = ((jobsRes.values || []) as Array<Record<string, unknown>>).map(
        (row) => ({
          id: Number(row.id),
          origin: String(row.origin || ''),
          startUrl: String(row.start_url || ''),
          scannedAt: String(row.scanned_at || ''),
          robotsStatus: String(row.robots_status || 'not_found'),
          sitemapUrlsFound: Number(row.sitemap_urls_found) || 0,
          pagesScanned: Number(row.pages_scanned) || 0,
          candidatesFound: Number(row.candidates_found) || 0,
          newCount: Number(row.new_count) || 0,
          changedCount: Number(row.changed_count) || 0,
          missingCount: Number(row.missing_count) || 0,
          importedCount: Number(row.imported_count) || 0,
        })
      );

      const trendsRes = await db.query('SELECT * FROM trends ORDER BY id DESC');
      const trends: TrendObservation[] = ((trendsRes.values || []) as Array<Record<string, unknown>>).map(
        (row) => ({
          id: Number(row.id),
          name: String(row.name || ''),
          url: String(row.url || ''),
          market: String(row.market || 'Global'),
          fit: String(row.fit || ''),
          observationType:
            row.observation_type === 'competitor' ||
            row.observation_type === 'customer_question' ||
            row.observation_type === 'seasonal'
              ? row.observation_type
              : 'trend',
          suggestedFormat: row.suggested_format ? String(row.suggested_format) : undefined,
          productId: row.product_id !== null && row.product_id !== undefined ? Number(row.product_id) : undefined,
          productName: row.product_name ? String(row.product_name) : undefined,
          sourceDate: String(row.source_date || ''),
        })
      );

      const campaignsRes = await db.query(
        `SELECT c.*,
                m.media_id AS m_media_id,
                m.kind AS m_kind,
                m.file_name AS m_file_name,
                m.mime_type AS m_mime_type,
                m.size_bytes AS m_size_bytes,
                m.source AS m_source,
                m.aspect_ratio AS m_aspect_ratio,
                m.file_path AS m_file_path
         FROM campaigns c
         LEFT JOIN media_refs m ON c.media_id = m.media_id
         ORDER BY c.id DESC`
      );
      const campaigns: CampaignDraft[] = ((campaignsRes.values || []) as Array<Record<string, unknown>>).map(
        (row) => ({
          id: Number(row.id),
          brand: String(row.brand || business.name),
          product: String(row.product || ''),
          productId: row.product_id !== null && row.product_id !== undefined ? Number(row.product_id) : undefined,
          goal: String(row.goal || 'Build awareness'),
          format: String(row.format || 'Myth vs fact'),
          hook: String(row.hook || ''),
          script: String(row.script || ''),
          caption: String(row.caption || ''),
          hashtags: String(row.hashtags || ''),
          status:
            row.status === 'Approved for manual publishing'
              ? 'Approved for manual publishing'
              : 'Pending review',
          created: String(row.created || ''),
          facts: String(row.facts || ''),
          insight: String(row.insight || ''),
          cta: String(row.cta || ''),
          destinationUrl: row.destination_url ? String(row.destination_url) : undefined,
          platform: row.platform ? String(row.platform) : undefined,
          scheduledFor: row.scheduled_for ? String(row.scheduled_for) : undefined,
          trackedLinkCode: row.tracked_link_code ? String(row.tracked_link_code) : undefined,
          trackedShortUrl: row.tracked_short_url ? String(row.tracked_short_url) : undefined,
          claimNotices: parseJsonStringArray(row.claim_notices_json),
          generationMode:
            row.generation_mode === 'agent'
              ? 'agent'
              : row.generation_mode === 'template'
                ? 'template'
                : undefined,
          conceptSummary: row.concept_summary ? String(row.concept_summary) : undefined,
          factsUsed: parseOptionalJsonStringArray(row.facts_used_json),
          agentNotes: parseOptionalJsonStringArray(row.agent_notes_json),
          media: rowToMediaRef(row),
        })
      );

      const resultsRes = await db.query('SELECT * FROM results ORDER BY id DESC');
      const results: ResultEntry[] = ((resultsRes.values || []) as Array<Record<string, unknown>>).map(
        (row) => ({
          id: Number(row.id),
          name: String(row.name || ''),
          url: String(row.url || ''),
          campaignId: row.campaign_id !== null && row.campaign_id !== undefined ? Number(row.campaign_id) : undefined,
          productId: row.product_id !== null && row.product_id !== undefined ? Number(row.product_id) : undefined,
          productName: row.product_name ? String(row.product_name) : undefined,
          format: row.format ? String(row.format) : undefined,
          goal: row.goal ? String(row.goal) : undefined,
          views: Number(row.views) || 0,
          likes: Number(row.likes) || 0,
          comments: Number(row.comments) || 0,
          shares: Number(row.shares) || 0,
          clicks: row.clicks !== null && row.clicks !== undefined ? Number(row.clicks) : undefined,
          conversions:
            row.conversions !== null && row.conversions !== undefined
              ? Number(row.conversions)
              : undefined,
          outcomeRating:
            row.outcome_rating === 'strong' ||
            row.outcome_rating === 'average' ||
            row.outcome_rating === 'weak'
              ? row.outcome_rating
              : undefined,
          keyTakeaway: row.key_takeaway ? String(row.key_takeaway) : undefined,
          date: String(row.date || ''),
          notes: row.notes ? String(row.notes) : undefined,
        })
      );

      const data: WorkspaceData = {
        version: WORKSPACE_DATA_VERSION,
        business,
        products,
        importJobs,
        trends,
        campaigns,
        results,
      };

      return {
        data,
        storageEngine: 'sqlite',
        migratedFromLegacy,
      };
    });
  }

  saveBusiness(profile: BusinessProfile): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await this.upsertBusinessRow(db, profile);
      return 'sqlite' as const;
    });
  }

  upsertProduct(product: ProductRecord): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        await this.upsertProductRow(db, product);
      });
      return 'sqlite' as const;
    });
  }

  deleteProduct(id: number): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        const existingRes = await db.query(
          'SELECT media_id FROM products WHERE id = ?',
          [id]
        );
        const oldMediaId = existingRes.values?.[0]?.media_id
          ? String(existingRes.values[0].media_id)
          : null;
        await db.run('DELETE FROM products WHERE id = ?', [id], false);
        await this.pruneOrphanedMediaRef(db, oldMediaId);
      });
      return 'sqlite' as const;
    });
  }

  insertImportedProducts(
    products: ProductRecord[],
    job: ImportJobRecord
  ): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        for (const product of products) {
          await this.upsertProductRow(db, product);
        }
        await this.upsertImportJobRow(db, job);
        await db.run(
          `DELETE FROM import_jobs
           WHERE id NOT IN (SELECT id FROM import_jobs ORDER BY id DESC LIMIT 20)`,
          [],
          false
        );
      });
      return 'sqlite' as const;
    });
  }

  bulkUpdateProducts(products: ProductRecord[]): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        for (const product of products) {
          await this.upsertProductRow(db, product);
        }
      });
      return 'sqlite' as const;
    });
  }

  addTrend(trend: TrendObservation): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await this.upsertTrendRow(db, trend);
      return 'sqlite' as const;
    });
  }

  deleteTrend(id: number): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await db.run('DELETE FROM trends WHERE id = ?', [id], false);
      return 'sqlite' as const;
    });
  }

  upsertCampaign(campaign: CampaignDraft): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        await this.upsertCampaignRow(db, campaign);
      });
      return 'sqlite' as const;
    });
  }

  deleteCampaign(id: number): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        const existingRes = await db.query(
          'SELECT media_id FROM campaigns WHERE id = ?',
          [id]
        );
        const oldMediaId = existingRes.values?.[0]?.media_id
          ? String(existingRes.values[0].media_id)
          : null;
        await db.run('DELETE FROM campaigns WHERE id = ?', [id], false);
        await this.pruneOrphanedMediaRef(db, oldMediaId);
      });
      return 'sqlite' as const;
    });
  }

  addResult(entry: ResultEntry): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await this.upsertResultRow(db, entry);
      return 'sqlite' as const;
    });
  }

  deleteResult(id: number): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await db.run('DELETE FROM results WHERE id = ?', [id], false);
      return 'sqlite' as const;
    });
  }

  replaceWorkspace(data: WorkspaceData): Promise<StorageEngine> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        await this.clearWorkspaceTables(db);
        await this.upsertBusinessRow(db, data.business);

        for (const product of data.products) {
          await this.upsertProductRow(db, product);
        }
        for (const job of data.importJobs.slice(0, 20)) {
          await this.upsertImportJobRow(db, job);
        }
        for (const trend of data.trends) {
          await this.upsertTrendRow(db, trend);
        }
        for (const campaign of data.campaigns) {
          await this.upsertCampaignRow(db, campaign);
        }
        for (const entry of data.results) {
          await this.upsertResultRow(db, entry);
        }
      });
      return 'sqlite' as const;
    });
  }

  restoreWorkspaceJson(raw: unknown): Promise<{
    data: WorkspaceData;
    migration: WorkspaceMigrationSummary;
  }> {
    const validated = validateImportedWorkspaceJson(raw);
    if (!validated) {
      return Promise.reject(
        new Error('Selected file is not a valid TrendPilot workspace backup.')
      );
    }

    return sqliteDbManager.enqueue(async (db) => {
      const { prepared, counts } = await runAtomicWorkspaceMigration(
        db,
        validated,
        'json_restore',
        this.getWriter()
      );
      return {
        data: prepared,
        migration: {
          migrated: true,
          source: 'json_restore',
          counts: {
            products: counts.products,
            importJobs: counts.importJobs,
            trends: counts.trends,
            campaigns: counts.campaigns,
            results: counts.results,
          },
          storageEngine: 'sqlite' as const,
        },
      };
    });
  }

  validateImportJson(raw: unknown): WorkspaceData | null {
    return validateImportedWorkspaceJson(raw);
  }
}
