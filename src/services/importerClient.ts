import { apiUrl, ownerFetch } from './apiBase';
import type {
  ChangeDetectionSummary,
  ChangedCandidate,
  ImportScanResponse,
  ImportedCandidate,
  ProductRecord,
} from '../types/trendpilot';

export function normalizeUrlForMatch(urlStr: string): string {
  try {
    const parsed = new URL(urlStr.trim());
    parsed.hash = '';
    const cleanedPath = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${parsed.origin.toLowerCase()}${cleanedPath}${parsed.search}`;
  } catch {
    return urlStr.trim().toLowerCase();
  }
}

export async function scanWebsiteForProducts(
  url: string,
  maxPages = 15
): Promise<ImportScanResponse> {
  const response = await ownerFetch(apiUrl('/api/importer/scan'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, maxPages }),
  });
  const payload = await response.json();
  if (!response.ok) {
    throw new Error(payload?.error || `Scan failed (${response.status})`);
  }
  return payload as ImportScanResponse;
}

export function detectCatalogChanges(
  scan: ImportScanResponse,
  existingProducts: ProductRecord[]
): ChangeDetectionSummary {
  const newItems: ImportedCandidate[] = [];
  const changedItems: ChangedCandidate[] = [];
  const unchangedItems: ImportedCandidate[] = [];
  const matchedExistingIds = new Set<number>();

  const matchExisting = (candidate: ImportedCandidate): ProductRecord | undefined => {
    const candCanon = normalizeUrlForMatch(candidate.canonicalUrl);
    const candUrl = normalizeUrlForMatch(candidate.url);

    return existingProducts.find((prod) => {
      if (prod.url) {
        const prodUrl = normalizeUrlForMatch(prod.url);
        if (prodUrl === candCanon || prodUrl === candUrl) return true;
      }
      if (candidate.sku && prod.sku && candidate.sku.toLowerCase() === prod.sku.toLowerCase()) {
        return true;
      }
      if (
        candidate.name &&
        prod.name &&
        candidate.name.trim().toLowerCase() === prod.name.trim().toLowerCase() &&
        prod.sourceOrigin === scan.origin
      ) {
        return true;
      }
      return false;
    });
  };

  for (const cand of scan.candidates) {
    const existing = matchExisting(cand);
    if (!existing) {
      newItems.push(cand);
      continue;
    }

    matchedExistingIds.add(existing.id);

    const changedFields: ChangedCandidate['changedFields'] = [];
    if (cand.name.trim() && cand.name.trim() !== existing.name.trim()) {
      changedFields.push('name');
    }
    if (cand.price.trim() && cand.price.trim() !== existing.price.trim()) {
      changedFields.push('price');
    }
    if (
      cand.factsDraft.trim() &&
      cand.factsDraft.trim() !== existing.facts.trim() &&
      existing.sourceType === 'website_import'
    ) {
      changedFields.push('facts');
    }
    if (
      cand.type.trim() &&
      cand.type.trim() !== existing.type.trim() &&
      existing.sourceType === 'website_import'
    ) {
      changedFields.push('type');
    }

    if (changedFields.length > 0) {
      changedItems.push({
        candidate: cand,
        existingProduct: existing,
        changedFields,
      });
    } else {
      unchangedItems.push(cand);
    }
  }

  const missingProducts = existingProducts.filter(
    (prod) =>
      prod.sourceType === 'website_import' &&
      prod.sourceOrigin === scan.origin &&
      !matchedExistingIds.has(prod.id)
  );

  return {
    newItems,
    changedItems,
    unchangedItems,
    missingProducts,
  };
}
