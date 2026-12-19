import type { SQLiteDBConnection } from '@capacitor-community/sqlite';
import type {
  LeadPageFormConfig,
  LeadPageLink,
  LeadPageRecord,
  LeadSubmissionRecord,
  LeadSubmissionStatus,
  TrackedLinkRecord,
  TrafficSummaryResponse,
} from '../types/trendpilot';
import type {
  ApplySyncSnapshotInput,
  LocalRelaySnapshot,
  RelayCacheRepository,
  SyncRunStatus,
} from './relayCacheRepository';
import { sqliteDbManager } from './sqliteDbManager';

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToLeadPage(row: Record<string, unknown>): LeadPageRecord {
  const defaultForm: LeadPageFormConfig = {
    enabled: true,
    heading: 'Ask a question or request product details',
    submitLabel: 'Send inquiry',
    successMessage: 'Thank you — we received your inquiry and will follow up shortly.',
    collectPhone: false,
    collectInterest: false,
    interestLabel: 'Topic',
    interestOptions: [],
    collectMessage: true,
    consentText: 'I agree to receive a reply regarding this inquiry.',
  };

  return {
    id: String(row.id || ''),
    slug: String(row.slug || ''),
    title: String(row.title || ''),
    subtitle: String(row.subtitle || ''),
    brandName: String(row.brand_name || ''),
    market: row.market ? String(row.market) : undefined,
    featuredProductName: row.featured_product_name
      ? String(row.featured_product_name)
      : undefined,
    featuredProductFacts: row.featured_product_facts
      ? String(row.featured_product_facts)
      : undefined,
    published: Boolean(Number(row.published)),
    links: parseJsonSafe<LeadPageLink[]>(row.links_json, []),
    form: {
      ...defaultForm,
      ...parseJsonSafe<Partial<LeadPageFormConfig>>(row.form_json, {}),
    },
    viewCount: Number(row.view_count) || 0,
    submissionCount: Number(row.submission_count) || 0,
    createdAt: String(row.created_at || ''),
    updatedAt: String(row.updated_at || ''),
  };
}

function rowToLead(row: Record<string, unknown>): LeadSubmissionRecord {
  const rawStatus = String(row.status || 'New');
  const status: LeadSubmissionStatus =
    rawStatus === 'Contacted' || rawStatus === 'Converted' || rawStatus === 'Archived'
      ? rawStatus
      : 'New';

  return {
    id: String(row.id || ''),
    pageId: String(row.page_id || ''),
    pageSlug: String(row.page_slug || ''),
    pageTitle: String(row.page_title || ''),
    name: String(row.name || ''),
    email: String(row.email || ''),
    phone: row.phone ? String(row.phone) : undefined,
    interest: row.interest ? String(row.interest) : undefined,
    message: row.message ? String(row.message) : undefined,
    consentGiven: Boolean(Number(row.consent_given)),
    status,
    utmSource: row.utm_source ? String(row.utm_source) : undefined,
    utmMedium: row.utm_medium ? String(row.utm_medium) : undefined,
    utmCampaign: row.utm_campaign ? String(row.utm_campaign) : undefined,
    country: String(row.country || 'Unknown'),
    region: String(row.region || 'Unknown'),
    city: String(row.city || 'Unknown'),
    deviceType: String(row.device_type || 'Desktop'),
    createdAt: String(row.created_at || ''),
  };
}

function rowToTrackedLink(row: Record<string, unknown>): TrackedLinkRecord {
  return {
    code: String(row.code || ''),
    label: String(row.label || ''),
    destinationUrl: String(row.destination_url || ''),
    campaignId:
      row.campaign_id !== null && row.campaign_id !== undefined
        ? Number(row.campaign_id)
        : undefined,
    productId:
      row.product_id !== null && row.product_id !== undefined
        ? Number(row.product_id)
        : undefined,
    platform: row.platform ? String(row.platform) : undefined,
    utmSource: row.utm_source ? String(row.utm_source) : undefined,
    utmMedium: row.utm_medium ? String(row.utm_medium) : undefined,
    utmCampaign: row.utm_campaign ? String(row.utm_campaign) : undefined,
    createdAt: String(row.created_at || ''),
    humanClicks: Number(row.human_clicks) || 0,
    botHits: Number(row.bot_hits) || 0,
    lastClickedAt: row.last_clicked_at ? String(row.last_clicked_at) : undefined,
  };
}

export class SqliteRelayCacheRepository implements RelayCacheRepository {
  private async ensureSyncStateRow(db: SQLiteDBConnection): Promise<void> {
    await db.run(
      `INSERT OR IGNORE INTO relay_sync_state (
         id, traffic_summary_json, deleted_page_ids_json, deleted_lead_ids_json,
         deleted_link_codes_json, last_synced_at, last_sync_status, last_sync_message, auto_sync_on_open
       ) VALUES (1, NULL, '[]', '[]', '[]', NULL, 'idle', '', 0)`,
      [],
      false
    );
  }

  private async upsertPageRow(
    db: SQLiteDBConnection,
    page: LeadPageRecord,
    syncState: 'synced' | 'pending_push'
  ): Promise<void> {
    await db.run(
      `INSERT INTO relay_lead_pages (
         id, slug, title, subtitle, brand_name, market, featured_product_name,
         featured_product_facts, published, links_json, form_json,
         view_count, submission_count, created_at, updated_at, sync_state
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         slug = excluded.slug,
         title = excluded.title,
         subtitle = excluded.subtitle,
         brand_name = excluded.brand_name,
         market = excluded.market,
         featured_product_name = excluded.featured_product_name,
         featured_product_facts = excluded.featured_product_facts,
         published = excluded.published,
         links_json = excluded.links_json,
         form_json = excluded.form_json,
         view_count = excluded.view_count,
         submission_count = excluded.submission_count,
         created_at = excluded.created_at,
         updated_at = excluded.updated_at,
         sync_state = excluded.sync_state`,
      [
        page.id,
        page.slug,
        page.title,
        page.subtitle || '',
        page.brandName || '',
        page.market ?? null,
        page.featuredProductName ?? null,
        page.featuredProductFacts ?? null,
        page.published ? 1 : 0,
        JSON.stringify(page.links || []),
        JSON.stringify(page.form || {}),
        Number(page.viewCount) || 0,
        Number(page.submissionCount) || 0,
        page.createdAt,
        page.updatedAt,
        syncState,
      ],
      false
    );
  }

  private async upsertLeadRow(
    db: SQLiteDBConnection,
    lead: LeadSubmissionRecord,
    syncState: 'synced' | 'pending_status'
  ): Promise<void> {
    await db.run(
      `INSERT INTO relay_leads (
         id, page_id, page_slug, page_title, name, email, phone, interest, message,
         consent_given, status, utm_source, utm_medium, utm_campaign,
         country, region, city, device_type, created_at, sync_state
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         page_id = excluded.page_id,
         page_slug = excluded.page_slug,
         page_title = excluded.page_title,
         name = excluded.name,
         email = excluded.email,
         phone = excluded.phone,
         interest = excluded.interest,
         message = excluded.message,
         consent_given = excluded.consent_given,
         status = excluded.status,
         utm_source = excluded.utm_source,
         utm_medium = excluded.utm_medium,
         utm_campaign = excluded.utm_campaign,
         country = excluded.country,
         region = excluded.region,
         city = excluded.city,
         device_type = excluded.device_type,
         created_at = excluded.created_at,
         sync_state = excluded.sync_state`,
      [
        lead.id,
        lead.pageId,
        lead.pageSlug,
        lead.pageTitle,
        lead.name,
        lead.email,
        lead.phone ?? null,
        lead.interest ?? null,
        lead.message ?? null,
        lead.consentGiven ? 1 : 0,
        lead.status,
        lead.utmSource ?? null,
        lead.utmMedium ?? null,
        lead.utmCampaign ?? null,
        lead.country || 'Unknown',
        lead.region || 'Unknown',
        lead.city || 'Unknown',
        lead.deviceType || 'Desktop',
        lead.createdAt,
        syncState,
      ],
      false
    );
  }

  private async upsertTrackedLinkRow(
    db: SQLiteDBConnection,
    link: TrackedLinkRecord,
    syncState: 'synced' | 'pending_push'
  ): Promise<void> {
    await db.run(
      `INSERT INTO relay_tracked_links (
         code, label, destination_url, campaign_id, product_id, platform,
         utm_source, utm_medium, utm_campaign, created_at,
         human_clicks, bot_hits, last_clicked_at, sync_state
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET
         label = excluded.label,
         destination_url = excluded.destination_url,
         campaign_id = excluded.campaign_id,
         product_id = excluded.product_id,
         platform = excluded.platform,
         utm_source = excluded.utm_source,
         utm_medium = excluded.utm_medium,
         utm_campaign = excluded.utm_campaign,
         created_at = excluded.created_at,
         human_clicks = excluded.human_clicks,
         bot_hits = excluded.bot_hits,
         last_clicked_at = excluded.last_clicked_at,
         sync_state = excluded.sync_state`,
      [
        link.code,
        link.label,
        link.destinationUrl,
        link.campaignId ?? null,
        link.productId ?? null,
        link.platform ?? null,
        link.utmSource ?? null,
        link.utmMedium ?? null,
        link.utmCampaign ?? null,
        link.createdAt,
        Number(link.humanClicks) || 0,
        Number(link.botHits) || 0,
        link.lastClickedAt ?? null,
        syncState,
      ],
      false
    );
  }

  private async readSnapshotFromDb(db: SQLiteDBConnection): Promise<LocalRelaySnapshot> {
    await this.ensureSyncStateRow(db);

    const [pagesRes, leadsRes, linksRes, stateRes] = await Promise.all([
      db.query('SELECT * FROM relay_lead_pages ORDER BY created_at DESC'),
      db.query('SELECT * FROM relay_leads ORDER BY created_at DESC'),
      db.query('SELECT * FROM relay_tracked_links ORDER BY created_at DESC'),
      db.query('SELECT * FROM relay_sync_state WHERE id = 1'),
    ]);

    const pageRows = (pagesRes.values || []) as Array<Record<string, unknown>>;
    const leadRows = (leadsRes.values || []) as Array<Record<string, unknown>>;
    const linkRows = (linksRes.values || []) as Array<Record<string, unknown>>;
    const stateRow = (stateRes.values?.[0] || {}) as Record<string, unknown>;

    const pages = pageRows.map(rowToLeadPage);
    const leads = leadRows.map(rowToLead);
    const trackedLinks = linkRows.map(rowToTrackedLink);

    const pendingPageIds = pageRows
      .filter((r) => r.sync_state === 'pending_push')
      .map((r) => String(r.id));
    const pendingLeadStatusIds = leadRows
      .filter((r) => r.sync_state === 'pending_status')
      .map((r) => String(r.id));
    const pendingLinkCodes = linkRows
      .filter((r) => r.sync_state === 'pending_push')
      .map((r) => String(r.code));

    const deletedPageIds = parseJsonSafe<string[]>(stateRow.deleted_page_ids_json, []);
    const deletedLeadIds = parseJsonSafe<string[]>(stateRow.deleted_lead_ids_json, []);
    const deletedLinkCodes = parseJsonSafe<string[]>(stateRow.deleted_link_codes_json, []);
    const trafficSummary = parseJsonSafe<TrafficSummaryResponse | null>(
      stateRow.traffic_summary_json,
      null
    );

    const rawStatus = String(stateRow.last_sync_status || 'idle');
    const lastSyncStatus: SyncRunStatus =
      rawStatus === 'success' || rawStatus === 'partial' || rawStatus === 'error'
        ? rawStatus
        : 'idle';

    const pendingCount =
      pendingPageIds.length +
      pendingLeadStatusIds.length +
      pendingLinkCodes.length +
      deletedPageIds.length +
      deletedLeadIds.length +
      deletedLinkCodes.length;

    return {
      pages,
      leads,
      trackedLinks,
      trafficSummary: trafficSummary
        ? {
            ...trafficSummary,
            links: trackedLinks.length > 0 ? trackedLinks : trafficSummary.links,
          }
        : null,
      pendingPageIds,
      pendingLinkCodes,
      pendingLeadStatusIds,
      deletedPageIds,
      deletedLeadIds,
      deletedLinkCodes,
      pendingCount,
      lastSyncedAt: stateRow.last_synced_at ? String(stateRow.last_synced_at) : undefined,
      lastSyncStatus,
      lastSyncMessage: String(stateRow.last_sync_message || ''),
      autoSyncOnOpen: Boolean(Number(stateRow.auto_sync_on_open)),
      storageEngine: 'sqlite',
    };
  }

  loadSnapshot(): Promise<LocalRelaySnapshot> {
    return sqliteDbManager.enqueue((db) => this.readSnapshotFromDb(db));
  }

  saveLocalLeadPage(page: LeadPageRecord, markPending = true): Promise<void> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        await this.ensureSyncStateRow(db);
        await this.upsertPageRow(db, page, markPending ? 'pending_push' : 'synced');
        if (markPending) {
          const stateRes = await db.query(
            'SELECT deleted_page_ids_json FROM relay_sync_state WHERE id = 1'
          );
          const deleted = parseJsonSafe<string[]>(
            stateRes.values?.[0]?.deleted_page_ids_json,
            []
          ).filter((id) => id !== page.id);
          await db.run(
            'UPDATE relay_sync_state SET deleted_page_ids_json = ? WHERE id = 1',
            [JSON.stringify(deleted)],
            false
          );
        }
      });
    });
  }

  deleteLocalLeadPage(pageId: string, markDeleted = true): Promise<void> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        await this.ensureSyncStateRow(db);
        await db.run('DELETE FROM relay_lead_pages WHERE id = ?', [pageId], false);
        const stateRes = await db.query(
          'SELECT deleted_page_ids_json FROM relay_sync_state WHERE id = 1'
        );
        const deleted = parseJsonSafe<string[]>(
          stateRes.values?.[0]?.deleted_page_ids_json,
          []
        );
        const nextDeleted = markDeleted
          ? Array.from(new Set([...deleted, pageId]))
          : deleted.filter((id) => id !== pageId);
        await db.run(
          'UPDATE relay_sync_state SET deleted_page_ids_json = ? WHERE id = 1',
          [JSON.stringify(nextDeleted)],
          false
        );
      });
    });
  }

  updateLocalLeadStatus(
    leadId: string,
    status: LeadSubmissionStatus,
    markPending = true
  ): Promise<void> {
    return sqliteDbManager.enqueue(async (db) => {
      await db.run(
        'UPDATE relay_leads SET status = ?, sync_state = ? WHERE id = ?',
        [status, markPending ? 'pending_status' : 'synced', leadId],
        false
      );
    });
  }

  deleteLocalLead(leadId: string, markDeleted = true): Promise<void> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        await this.ensureSyncStateRow(db);
        await db.run('DELETE FROM relay_leads WHERE id = ?', [leadId], false);
        const stateRes = await db.query(
          'SELECT deleted_lead_ids_json FROM relay_sync_state WHERE id = 1'
        );
        const deleted = parseJsonSafe<string[]>(
          stateRes.values?.[0]?.deleted_lead_ids_json,
          []
        );
        const nextDeleted = markDeleted
          ? Array.from(new Set([...deleted, leadId]))
          : deleted.filter((id) => id !== leadId);
        await db.run(
          'UPDATE relay_sync_state SET deleted_lead_ids_json = ? WHERE id = 1',
          [JSON.stringify(nextDeleted)],
          false
        );
      });
    });
  }

  saveLocalTrackedLink(link: TrackedLinkRecord, markPending = true): Promise<void> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        await this.ensureSyncStateRow(db);
        await this.upsertTrackedLinkRow(
          db,
          link,
          markPending ? 'pending_push' : 'synced'
        );
        if (markPending) {
          const stateRes = await db.query(
            'SELECT deleted_link_codes_json FROM relay_sync_state WHERE id = 1'
          );
          const deleted = parseJsonSafe<string[]>(
            stateRes.values?.[0]?.deleted_link_codes_json,
            []
          ).filter((code) => code !== link.code);
          await db.run(
            'UPDATE relay_sync_state SET deleted_link_codes_json = ? WHERE id = 1',
            [JSON.stringify(deleted)],
            false
          );
        }
      });
    });
  }

  deleteLocalTrackedLink(code: string, markDeleted = true): Promise<void> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        await this.ensureSyncStateRow(db);
        await db.run('DELETE FROM relay_tracked_links WHERE code = ?', [code], false);
        const stateRes = await db.query(
          'SELECT deleted_link_codes_json FROM relay_sync_state WHERE id = 1'
        );
        const deleted = parseJsonSafe<string[]>(
          stateRes.values?.[0]?.deleted_link_codes_json,
          []
        );
        const nextDeleted = markDeleted
          ? Array.from(new Set([...deleted, code]))
          : deleted.filter((c) => c !== code);
        await db.run(
          'UPDATE relay_sync_state SET deleted_link_codes_json = ? WHERE id = 1',
          [JSON.stringify(nextDeleted)],
          false
        );
      });
    });
  }

  applyServerSyncSnapshot(input: ApplySyncSnapshotInput): Promise<LocalRelaySnapshot> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        await this.ensureSyncStateRow(db);

        const stateRes = await db.query('SELECT * FROM relay_sync_state WHERE id = 1');
        const stateRow = (stateRes.values?.[0] || {}) as Record<string, unknown>;

        const clearedDeletedPages = new Set(input.clearedDeletedPageIds || []);
        const clearedDeletedLeads = new Set(input.clearedDeletedLeadIds || []);
        const clearedDeletedLinks = new Set(input.clearedDeletedLinkCodes || []);

        const remainingDeletedPages = parseJsonSafe<string[]>(
          stateRow.deleted_page_ids_json,
          []
        ).filter((id) => !clearedDeletedPages.has(id));
        const remainingDeletedLeads = parseJsonSafe<string[]>(
          stateRow.deleted_lead_ids_json,
          []
        ).filter((id) => !clearedDeletedLeads.has(id));
        const remainingDeletedLinks = parseJsonSafe<string[]>(
          stateRow.deleted_link_codes_json,
          []
        ).filter((c) => !clearedDeletedLinks.has(c));

        // Preserve any items marked pending that were created/edited outside the cleared set
        const clearedPages = new Set(input.clearedPageIds || []);
        const pendingPagesRes = await db.query(
          "SELECT * FROM relay_lead_pages WHERE sync_state = 'pending_push'"
        );
        const pendingPages = ((pendingPagesRes.values || []) as Array<Record<string, unknown>>)
          .map(rowToLeadPage)
          .filter((p) => !clearedPages.has(p.id) && !remainingDeletedPages.includes(p.id));
        const stillPendingPageIds = new Set(pendingPages.map((p) => p.id));

        await db.run('DELETE FROM relay_lead_pages', [], false);
        for (const page of input.pages) {
          if (stillPendingPageIds.has(page.id) || remainingDeletedPages.includes(page.id)) {
            continue;
          }
          await this.upsertPageRow(db, page, 'synced');
        }
        for (const pendingPage of pendingPages) {
          await this.upsertPageRow(db, pendingPage, 'pending_push');
        }

        // Leads
        const clearedLeads = new Set(input.clearedLeadIds || []);
        const pendingLeadsRes = await db.query(
          "SELECT id, status FROM relay_leads WHERE sync_state = 'pending_status'"
        );
        const pendingLeadStatuses = new Map<string, LeadSubmissionStatus>();
        for (const row of (pendingLeadsRes.values || []) as Array<Record<string, unknown>>) {
          const id = String(row.id);
          if (!clearedLeads.has(id)) {
            pendingLeadStatuses.set(id, String(row.status) as LeadSubmissionStatus);
          }
        }

        await db.run('DELETE FROM relay_leads', [], false);
        for (const lead of input.leads) {
          if (remainingDeletedLeads.includes(lead.id)) continue;
          const pendingStatus = pendingLeadStatuses.get(lead.id);
          await this.upsertLeadRow(
            db,
            pendingStatus ? { ...lead, status: pendingStatus } : lead,
            pendingStatus ? 'pending_status' : 'synced'
          );
        }

        // Tracked links
        const clearedLinks = new Set(input.clearedLinkCodes || []);
        const pendingLinksRes = await db.query(
          "SELECT * FROM relay_tracked_links WHERE sync_state = 'pending_push'"
        );
        const pendingLinks = ((pendingLinksRes.values || []) as Array<Record<string, unknown>>)
          .map(rowToTrackedLink)
          .filter((l) => !clearedLinks.has(l.code) && !remainingDeletedLinks.includes(l.code));
        const stillPendingCodes = new Set(pendingLinks.map((l) => l.code));

        await db.run('DELETE FROM relay_tracked_links', [], false);
        for (const link of input.trafficSummary.links || []) {
          if (stillPendingCodes.has(link.code) || remainingDeletedLinks.includes(link.code)) {
            continue;
          }
          await this.upsertTrackedLinkRow(db, link, 'synced');
        }
        for (const pendingLink of pendingLinks) {
          await this.upsertTrackedLinkRow(db, pendingLink, 'pending_push');
        }

        await db.run(
          `UPDATE relay_sync_state SET
             traffic_summary_json = ?,
             deleted_page_ids_json = ?,
             deleted_lead_ids_json = ?,
             deleted_link_codes_json = ?,
             last_synced_at = ?,
             last_sync_status = ?,
             last_sync_message = ?
           WHERE id = 1`,
          [
            JSON.stringify(input.trafficSummary),
            JSON.stringify(remainingDeletedPages),
            JSON.stringify(remainingDeletedLeads),
            JSON.stringify(remainingDeletedLinks),
            input.syncedAt,
            input.status,
            input.message,
          ],
          false
        );
      });

      return this.readSnapshotFromDb(db);
    });
  }

  recordSyncOutcome(
    status: SyncRunStatus,
    message: string,
    syncedAt?: string
  ): Promise<void> {
    return sqliteDbManager.enqueue(async (db) => {
      await this.ensureSyncStateRow(db);
      if (syncedAt) {
        await db.run(
          `UPDATE relay_sync_state
           SET last_sync_status = ?, last_sync_message = ?, last_synced_at = ?
           WHERE id = 1`,
          [status, message, syncedAt],
          false
        );
      } else {
        await db.run(
          `UPDATE relay_sync_state
           SET last_sync_status = ?, last_sync_message = ?
           WHERE id = 1`,
          [status, message],
          false
        );
      }
    });
  }

  setAutoSyncOnOpen(enabled: boolean): Promise<void> {
    return sqliteDbManager.enqueue(async (db) => {
      await this.ensureSyncStateRow(db);
      await db.run(
        'UPDATE relay_sync_state SET auto_sync_on_open = ? WHERE id = 1',
        [enabled ? 1 : 0],
        false
      );
    });
  }

  cacheRemoteLeadData(
    remotePages: LeadPageRecord[],
    remoteLeads: LeadSubmissionRecord[]
  ): Promise<LocalRelaySnapshot> {
    return sqliteDbManager.enqueue(async (db) => {
      await sqliteDbManager.withTransaction(db, async () => {
        await this.ensureSyncStateRow(db);
        const stateRes = await db.query(
          'SELECT deleted_page_ids_json, deleted_lead_ids_json FROM relay_sync_state WHERE id = 1'
        );
        const stateRow = (stateRes.values?.[0] || {}) as Record<string, unknown>;
        const deletedPages = parseJsonSafe<string[]>(stateRow.deleted_page_ids_json, []);
        const deletedLeads = parseJsonSafe<string[]>(stateRow.deleted_lead_ids_json, []);

        const pendingPagesRes = await db.query(
          "SELECT * FROM relay_lead_pages WHERE sync_state = 'pending_push'"
        );
        const pendingPages = ((pendingPagesRes.values || []) as Array<Record<string, unknown>>)
          .map(rowToLeadPage)
          .filter((p) => !deletedPages.includes(p.id));
        const pendingPageIds = new Set(pendingPages.map((p) => p.id));

        await db.run('DELETE FROM relay_lead_pages', [], false);
        for (const page of remotePages) {
          if (pendingPageIds.has(page.id) || deletedPages.includes(page.id)) continue;
          await this.upsertPageRow(db, page, 'synced');
        }
        for (const pendingPage of pendingPages) {
          await this.upsertPageRow(db, pendingPage, 'pending_push');
        }

        const pendingLeadsRes = await db.query(
          "SELECT id, status FROM relay_leads WHERE sync_state = 'pending_status'"
        );
        const pendingLeadStatuses = new Map<string, LeadSubmissionStatus>();
        for (const row of (pendingLeadsRes.values || []) as Array<Record<string, unknown>>) {
          pendingLeadStatuses.set(String(row.id), String(row.status) as LeadSubmissionStatus);
        }

        await db.run('DELETE FROM relay_leads', [], false);
        for (const lead of remoteLeads) {
          if (deletedLeads.includes(lead.id)) continue;
          const pendingStatus = pendingLeadStatuses.get(lead.id);
          await this.upsertLeadRow(
            db,
            pendingStatus ? { ...lead, status: pendingStatus } : lead,
            pendingStatus ? 'pending_status' : 'synced'
          );
        }
      });

      return this.readSnapshotFromDb(db);
    });
  }

  cacheRemoteTrafficSummary(summary: TrafficSummaryResponse): Promise<TrafficSummaryResponse> {
    return sqliteDbManager.enqueue(async (db) => {
      let mergedLinks: TrackedLinkRecord[] = [];
      await sqliteDbManager.withTransaction(db, async () => {
        await this.ensureSyncStateRow(db);
        const stateRes = await db.query(
          'SELECT deleted_link_codes_json FROM relay_sync_state WHERE id = 1'
        );
        const deletedLinks = parseJsonSafe<string[]>(
          stateRes.values?.[0]?.deleted_link_codes_json,
          []
        );

        const pendingLinksRes = await db.query(
          "SELECT * FROM relay_tracked_links WHERE sync_state = 'pending_push'"
        );
        const pendingLinks = ((pendingLinksRes.values || []) as Array<Record<string, unknown>>)
          .map(rowToTrackedLink)
          .filter((l) => !deletedLinks.includes(l.code));
        const pendingCodes = new Set(pendingLinks.map((l) => l.code));

        await db.run('DELETE FROM relay_tracked_links', [], false);
        for (const link of summary.links || []) {
          if (pendingCodes.has(link.code) || deletedLinks.includes(link.code)) continue;
          await this.upsertTrackedLinkRow(db, link, 'synced');
          mergedLinks.push(link);
        }
        for (const pendingLink of pendingLinks) {
          await this.upsertTrackedLinkRow(db, pendingLink, 'pending_push');
        }
        mergedLinks = [...pendingLinks, ...mergedLinks];

        await db.run(
          'UPDATE relay_sync_state SET traffic_summary_json = ? WHERE id = 1',
          [JSON.stringify({ ...summary, links: mergedLinks })],
          false
        );
      });

      return {
        ...summary,
        links: mergedLinks,
      };
    });
  }
}
