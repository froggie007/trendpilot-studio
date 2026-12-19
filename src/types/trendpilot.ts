export type NavSection =
  | 'home'
  | 'business'
  | 'importer'
  | 'trends'
  | 'studio'
  | 'approval'
  | 'leads'
  | 'results';

export interface BusinessProfile {
  name: string;
  url: string;
  affiliateUrl?: string;
  affiliateParam?: string;
  category: string;
  market: string;
  audience: string;
  updatedAt?: string;
}

export type ProductSourceType = 'manual' | 'website_import';

export interface ProductRecord {
  id: number;
  name: string;
  url: string;
  imageUrl?: string;
  media?: CampaignMediaRef;
  price: string;
  currency?: string;
  sku?: string;
  type: string;
  facts: string;
  verifiedPoints?: string[];
  limits: string;
  requiredDisclaimers?: string;
  audienceNotes?: string;
  sourceType: ProductSourceType;
  sourceFingerprint?: string;
  sourceOrigin?: string;
  approvedForMarketing: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ImportedCandidate {
  url: string;
  canonicalUrl: string;
  name: string;
  price: string;
  currency: string;
  sku: string;
  type: string;
  factsDraft: string;
  imageUrl: string;
  extractionMethod: 'json-ld' | 'open-graph' | 'html-meta';
  isLikelyProduct: boolean;
  fingerprint: string;
  availability: string;
}

export interface ScanErrorItem {
  url: string;
  reason: string;
}

export interface ImportScanResponse {
  origin: string;
  normalizedStartUrl: string;
  robotsStatus: 'checked' | 'not_found' | 'unreachable';
  robotsDisallowedCount: number;
  sitemapUrlsFound: number;
  pagesScanned: number;
  skippedByRobots: number;
  candidates: ImportedCandidate[];
  errors: ScanErrorItem[];
  scannedAt: string;
}

export interface ChangedCandidate {
  candidate: ImportedCandidate;
  existingProduct: ProductRecord;
  changedFields: Array<'name' | 'price' | 'facts' | 'type'>;
}

export interface ChangeDetectionSummary {
  newItems: ImportedCandidate[];
  changedItems: ChangedCandidate[];
  unchangedItems: ImportedCandidate[];
  missingProducts: ProductRecord[];
}

export interface ImportJobRecord {
  id: number;
  origin: string;
  startUrl: string;
  scannedAt: string;
  robotsStatus: string;
  sitemapUrlsFound: number;
  pagesScanned: number;
  candidatesFound: number;
  newCount: number;
  changedCount: number;
  missingCount: number;
  importedCount: number;
}

export type ObservationType =
  | 'trend'
  | 'competitor'
  | 'customer_question'
  | 'seasonal';

export interface TrendObservation {
  id: number;
  name: string;
  url: string;
  market: string;
  fit: string;
  observationType?: ObservationType;
  suggestedFormat?: string;
  productId?: number;
  productName?: string;
  sourceDate: string;
}

export type CampaignStatus = 'Pending review' | 'Approved for manual publishing';

export interface CampaignMediaRef {
  mediaId: string;
  kind: 'image' | 'video' | 'file';
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  source: 'upload' | 'generated';
  aspectRatio?: string;
  nativePath?: string;
}

export interface CampaignDraft {
  id: number;
  brand: string;
  product: string;
  productId?: number;
  goal: string;
  format: string;
  hook: string;
  script: string;
  caption: string;
  hashtags: string;
  status: CampaignStatus;
  created: string;
  facts: string;
  insight: string;
  cta: string;
  destinationUrl?: string;
  platform?: string;
  scheduledFor?: string;
  trackedLinkCode?: string;
  trackedShortUrl?: string;
  claimNotices: string[];
  generationMode?: 'agent' | 'template';
  conceptSummary?: string;
  factsUsed?: string[];
  agentNotes?: string[];
  media?: CampaignMediaRef;
}

export interface TrackedLinkRecord {
  code: string;
  label: string;
  destinationUrl: string;
  campaignId?: number;
  productId?: number;
  platform?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  createdAt: string;
  humanClicks: number;
  botHits: number;
  lastClickedAt?: string;
}

export interface TrafficEventRecord {
  id: string;
  kind: 'link_click' | 'page_view' | 'conversion';
  linkCode?: string;
  siteId?: string;
  path?: string;
  referrerHost?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  platform?: string;
  country: string;
  region: string;
  city: string;
  timezone?: string;
  deviceType: 'Mobile' | 'Tablet' | 'Desktop' | 'Bot';
  browser: string;
  isBot: boolean;
  visitorHash: string;
  timestamp: string;
}

export interface TrafficSummaryResponse {
  totalHumanClicks: number;
  totalPageViews: number;
  totalConversions: number;
  totalBotFiltered: number;
  uniqueVisitors: number;
  links: TrackedLinkRecord[];
  topCountries: Array<{ label: string; count: number }>;
  topRegions: Array<{ label: string; count: number }>;
  topCities: Array<{ label: string; count: number }>;
  topSources: Array<{ label: string; count: number }>;
  topDevices: Array<{ label: string; count: number }>;
  recentEvents: TrafficEventRecord[];
}

export interface ResultEntry {
  id: number;
  name: string;
  url: string;
  campaignId?: number;
  productId?: number;
  productName?: string;
  format?: string;
  goal?: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  clicks?: number;
  conversions?: number;
  outcomeRating?: 'strong' | 'average' | 'weak';
  keyTakeaway?: string;
  date: string;
  notes?: string;
}

export type LeadSubmissionStatus = 'New' | 'Contacted' | 'Converted' | 'Archived';

export interface LeadPageLink {
  id: string;
  label: string;
  url: string;
  description?: string;
  trackedLinkCode?: string;
  kind?: 'link' | 'whatsapp' | 'call' | 'payment';
  phone?: string;
  message?: string;
}

export interface LeadPageFormConfig {
  enabled: boolean;
  heading: string;
  submitLabel: string;
  successMessage: string;
  collectPhone: boolean;
  collectInterest: boolean;
  interestLabel: string;
  interestOptions: string[];
  collectMessage: boolean;
  consentText: string;
}

export interface LeadPageRecord {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  brandName: string;
  market?: string;
  featuredProductName?: string;
  featuredProductFacts?: string;
  published: boolean;
  links: LeadPageLink[];
  form: LeadPageFormConfig;
  viewCount: number;
  submissionCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface LeadSubmissionRecord {
  id: string;
  pageId: string;
  pageSlug: string;
  pageTitle: string;
  name: string;
  email: string;
  phone?: string;
  interest?: string;
  message?: string;
  consentGiven: boolean;
  status: LeadSubmissionStatus;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  country: string;
  region: string;
  city: string;
  deviceType: string;
  createdAt: string;
}

export interface WorkspaceData {
  version: number;
  business: BusinessProfile;
  products: ProductRecord[];
  importJobs: ImportJobRecord[];
  trends: TrendObservation[];
  campaigns: CampaignDraft[];
  results: ResultEntry[];
}
