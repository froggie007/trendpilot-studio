export const SQLITE_DB_NAME = 'trendpilot_workspace';
export const SQLITE_SCHEMA_VERSION = 1;
export const WORKSPACE_DATA_VERSION = 3;

export const SQLITE_SCHEMA_DDL = `
CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS business_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  url TEXT NOT NULL,
  affiliate_url TEXT NOT NULL DEFAULT '',
  affiliate_param TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  market TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS media_refs (
  media_id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL,
  aspect_ratio TEXT,
  file_path TEXT,
  storage_dir TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  image_url TEXT,
  media_id TEXT REFERENCES media_refs(media_id) ON DELETE SET NULL,
  price TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT '',
  sku TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'Product',
  facts TEXT NOT NULL DEFAULT '',
  limits TEXT NOT NULL DEFAULT '',
  required_disclaimers TEXT NOT NULL DEFAULT '',
  audience_notes TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'manual',
  source_fingerprint TEXT,
  source_origin TEXT,
  approved_for_marketing INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_verified_points (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  point_text TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS import_jobs (
  id INTEGER PRIMARY KEY NOT NULL,
  origin TEXT NOT NULL,
  start_url TEXT NOT NULL,
  scanned_at TEXT NOT NULL,
  robots_status TEXT NOT NULL,
  sitemap_urls_found INTEGER NOT NULL DEFAULT 0,
  pages_scanned INTEGER NOT NULL DEFAULT 0,
  candidates_found INTEGER NOT NULL DEFAULT 0,
  new_count INTEGER NOT NULL DEFAULT 0,
  changed_count INTEGER NOT NULL DEFAULT 0,
  missing_count INTEGER NOT NULL DEFAULT 0,
  imported_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS trends (
  id INTEGER PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  market TEXT NOT NULL DEFAULT 'Global',
  fit TEXT NOT NULL DEFAULT '',
  observation_type TEXT NOT NULL DEFAULT 'trend',
  suggested_format TEXT,
  product_id INTEGER,
  product_name TEXT,
  source_date TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY NOT NULL,
  brand TEXT NOT NULL,
  product TEXT NOT NULL,
  product_id INTEGER,
  goal TEXT NOT NULL,
  format TEXT NOT NULL,
  hook TEXT NOT NULL DEFAULT '',
  script TEXT NOT NULL DEFAULT '',
  caption TEXT NOT NULL DEFAULT '',
  hashtags TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'Pending review',
  created TEXT NOT NULL,
  facts TEXT NOT NULL DEFAULT '',
  insight TEXT NOT NULL DEFAULT '',
  cta TEXT NOT NULL DEFAULT '',
  destination_url TEXT,
  platform TEXT,
  scheduled_for TEXT,
  tracked_link_code TEXT,
  tracked_short_url TEXT,
  claim_notices_json TEXT NOT NULL DEFAULT '[]',
  generation_mode TEXT,
  concept_summary TEXT,
  facts_used_json TEXT,
  agent_notes_json TEXT,
  media_id TEXT REFERENCES media_refs(media_id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS results (
  id INTEGER PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  campaign_id INTEGER,
  product_id INTEGER,
  product_name TEXT,
  format TEXT,
  goal TEXT,
  views INTEGER NOT NULL DEFAULT 0,
  likes INTEGER NOT NULL DEFAULT 0,
  comments INTEGER NOT NULL DEFAULT 0,
  shares INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER,
  conversions INTEGER,
  outcome_rating TEXT,
  key_takeaway TEXT,
  date TEXT NOT NULL,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_product_verified_points_product
  ON product_verified_points(product_id, position);
CREATE INDEX IF NOT EXISTS idx_products_source_approved
  ON products(source_type, approved_for_marketing);
CREATE INDEX IF NOT EXISTS idx_campaigns_status_schedule
  ON campaigns(status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_trends_product
  ON trends(product_id);
CREATE INDEX IF NOT EXISTS idx_results_campaign_product
  ON results(campaign_id, product_id);

CREATE TABLE IF NOT EXISTS relay_lead_pages (
  id TEXT PRIMARY KEY NOT NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT NOT NULL DEFAULT '',
  brand_name TEXT NOT NULL DEFAULT '',
  market TEXT,
  featured_product_name TEXT,
  featured_product_facts TEXT,
  published INTEGER NOT NULL DEFAULT 1,
  links_json TEXT NOT NULL DEFAULT '[]',
  form_json TEXT NOT NULL DEFAULT '{}',
  view_count INTEGER NOT NULL DEFAULT 0,
  submission_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'synced'
);

CREATE TABLE IF NOT EXISTS relay_leads (
  id TEXT PRIMARY KEY NOT NULL,
  page_id TEXT NOT NULL,
  page_slug TEXT NOT NULL,
  page_title TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  interest TEXT,
  message TEXT,
  consent_given INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'New',
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  country TEXT NOT NULL DEFAULT 'Unknown',
  region TEXT NOT NULL DEFAULT 'Unknown',
  city TEXT NOT NULL DEFAULT 'Unknown',
  device_type TEXT NOT NULL DEFAULT 'Desktop',
  created_at TEXT NOT NULL,
  sync_state TEXT NOT NULL DEFAULT 'synced'
);

CREATE TABLE IF NOT EXISTS relay_tracked_links (
  code TEXT PRIMARY KEY NOT NULL,
  label TEXT NOT NULL,
  destination_url TEXT NOT NULL,
  campaign_id INTEGER,
  product_id INTEGER,
  platform TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  created_at TEXT NOT NULL,
  human_clicks INTEGER NOT NULL DEFAULT 0,
  bot_hits INTEGER NOT NULL DEFAULT 0,
  last_clicked_at TEXT,
  sync_state TEXT NOT NULL DEFAULT 'synced'
);

CREATE TABLE IF NOT EXISTS relay_sync_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  traffic_summary_json TEXT,
  deleted_page_ids_json TEXT NOT NULL DEFAULT '[]',
  deleted_lead_ids_json TEXT NOT NULL DEFAULT '[]',
  deleted_link_codes_json TEXT NOT NULL DEFAULT '[]',
  last_synced_at TEXT,
  last_sync_status TEXT NOT NULL DEFAULT 'idle',
  last_sync_message TEXT NOT NULL DEFAULT '',
  auto_sync_on_open INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_relay_pages_sync_state
  ON relay_lead_pages(sync_state, updated_at);
CREATE INDEX IF NOT EXISTS idx_relay_leads_status_created
  ON relay_leads(status, created_at);
CREATE INDEX IF NOT EXISTS idx_relay_links_sync_state
  ON relay_tracked_links(sync_state, created_at);
`;
