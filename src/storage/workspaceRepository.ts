import { Capacitor } from '@capacitor/core';
import type {
  BusinessProfile,
  CampaignDraft,
  ImportJobRecord,
  ProductRecord,
  ResultEntry,
  TrendObservation,
  WorkspaceData,
} from '../types/trendpilot';
import {
  createDefaultWorkspace,
  loadWorkspace as loadFromLocalDb,
  saveWorkspace as saveToLocalDb,
  validateImportedWorkspaceJson,
} from './localDb';
import { SqliteWorkspaceRepository } from './sqliteWorkspaceRepository';

export type StorageEngine = 'indexeddb' | 'localstorage' | 'sqlite';

export interface WorkspaceMigrationSummary {
  migrated: boolean;
  source: 'indexeddb' | 'localstorage_mirror' | 'localstorage_legacy' | 'json_restore';
  counts: {
    products: number;
    importJobs: number;
    trends: number;
    campaigns: number;
    results: number;
  };
  storageEngine: StorageEngine;
}

export interface LoadWorkspaceResult {
  data: WorkspaceData;
  storageEngine: StorageEngine;
  migratedFromLegacy: boolean;
}

export interface WorkspaceRepository {
  loadWorkspace(): Promise<LoadWorkspaceResult>;
  saveBusiness(profile: BusinessProfile): Promise<StorageEngine>;
  upsertProduct(product: ProductRecord): Promise<StorageEngine>;
  deleteProduct(id: number): Promise<StorageEngine>;
  insertImportedProducts(
    products: ProductRecord[],
    job: ImportJobRecord
  ): Promise<StorageEngine>;
  bulkUpdateProducts(products: ProductRecord[]): Promise<StorageEngine>;
  addTrend(trend: TrendObservation): Promise<StorageEngine>;
  deleteTrend(id: number): Promise<StorageEngine>;
  upsertCampaign(campaign: CampaignDraft): Promise<StorageEngine>;
  deleteCampaign(id: number): Promise<StorageEngine>;
  addResult(entry: ResultEntry): Promise<StorageEngine>;
  deleteResult(id: number): Promise<StorageEngine>;
  replaceWorkspace(data: WorkspaceData): Promise<StorageEngine>;
  restoreWorkspaceJson(raw: unknown): Promise<{
    data: WorkspaceData;
    migration: WorkspaceMigrationSummary;
  }>;
  validateImportJson(raw: unknown): WorkspaceData | null;
}

export class BrowserWorkspaceRepository implements WorkspaceRepository {
  private cache: WorkspaceData | null = null;
  private writeQueue: Promise<unknown> = Promise.resolve();

  private async ensureLoaded(): Promise<WorkspaceData> {
    if (this.cache) return this.cache;
    const result = await loadFromLocalDb();
    this.cache = result.data;
    return result.data;
  }

  private enqueueWrite(
    mutator: (current: WorkspaceData) => WorkspaceData
  ): Promise<StorageEngine> {
    const task = this.writeQueue.then(async () => {
      const current = await this.ensureLoaded();
      const next = mutator(current);
      this.cache = next;
      return saveToLocalDb(next);
    });
    this.writeQueue = task.catch(() => undefined);
    return task;
  }

  async loadWorkspace(): Promise<LoadWorkspaceResult> {
    const result = await loadFromLocalDb();
    this.cache = result.data;
    return result;
  }

  saveBusiness(profile: BusinessProfile): Promise<StorageEngine> {
    return this.enqueueWrite((prev) => ({
      ...prev,
      business: profile,
    }));
  }

  upsertProduct(product: ProductRecord): Promise<StorageEngine> {
    return this.enqueueWrite((prev) => {
      const exists = prev.products.some((p) => p.id === product.id);
      return {
        ...prev,
        products: exists
          ? prev.products.map((p) => (p.id === product.id ? product : p))
          : [product, ...prev.products],
      };
    });
  }

  deleteProduct(id: number): Promise<StorageEngine> {
    return this.enqueueWrite((prev) => ({
      ...prev,
      products: prev.products.filter((p) => p.id !== id),
    }));
  }

  insertImportedProducts(
    products: ProductRecord[],
    job: ImportJobRecord
  ): Promise<StorageEngine> {
    return this.enqueueWrite((prev) => ({
      ...prev,
      products: [...products, ...prev.products],
      importJobs: [job, ...prev.importJobs].slice(0, 20),
    }));
  }

  bulkUpdateProducts(products: ProductRecord[]): Promise<StorageEngine> {
    const updateMap = new Map(products.map((p) => [p.id, p]));
    return this.enqueueWrite((prev) => ({
      ...prev,
      products: prev.products.map((p) => updateMap.get(p.id) ?? p),
    }));
  }

  addTrend(trend: TrendObservation): Promise<StorageEngine> {
    return this.enqueueWrite((prev) => ({
      ...prev,
      trends: prev.trends.some((t) => t.id === trend.id)
        ? prev.trends.map((t) => (t.id === trend.id ? trend : t))
        : [trend, ...prev.trends],
    }));
  }

  deleteTrend(id: number): Promise<StorageEngine> {
    return this.enqueueWrite((prev) => ({
      ...prev,
      trends: prev.trends.filter((t) => t.id !== id),
    }));
  }

  upsertCampaign(campaign: CampaignDraft): Promise<StorageEngine> {
    return this.enqueueWrite((prev) => {
      const exists = prev.campaigns.some((c) => c.id === campaign.id);
      return {
        ...prev,
        campaigns: exists
          ? prev.campaigns.map((c) => (c.id === campaign.id ? campaign : c))
          : [campaign, ...prev.campaigns],
      };
    });
  }

  deleteCampaign(id: number): Promise<StorageEngine> {
    return this.enqueueWrite((prev) => ({
      ...prev,
      campaigns: prev.campaigns.filter((c) => c.id !== id),
    }));
  }

  addResult(entry: ResultEntry): Promise<StorageEngine> {
    return this.enqueueWrite((prev) => ({
      ...prev,
      results: [entry, ...prev.results],
    }));
  }

  deleteResult(id: number): Promise<StorageEngine> {
    return this.enqueueWrite((prev) => ({
      ...prev,
      results: prev.results.filter((r) => r.id !== id),
    }));
  }

  replaceWorkspace(data: WorkspaceData): Promise<StorageEngine> {
    return this.enqueueWrite(() => data);
  }

  async restoreWorkspaceJson(raw: unknown): Promise<{
    data: WorkspaceData;
    migration: WorkspaceMigrationSummary;
  }> {
    const validated = validateImportedWorkspaceJson(raw);
    if (!validated) {
      throw new Error('Selected file is not a valid TrendPilot workspace backup.');
    }
    const storageEngine = await this.replaceWorkspace(validated);
    return {
      data: validated,
      migration: {
        migrated: true,
        source: 'json_restore',
        counts: {
          products: validated.products.length,
          importJobs: validated.importJobs.length,
          trends: validated.trends.length,
          campaigns: validated.campaigns.length,
          results: validated.results.length,
        },
        storageEngine,
      },
    };
  }

  validateImportJson(raw: unknown): WorkspaceData | null {
    return validateImportedWorkspaceJson(raw);
  }
}

export { createDefaultWorkspace };

export function createWorkspaceRepository(): WorkspaceRepository {
  if (Capacitor.isNativePlatform()) {
    return new SqliteWorkspaceRepository();
  }
  return new BrowserWorkspaceRepository();
}

export const workspaceRepo: WorkspaceRepository = createWorkspaceRepository();
