import type { ResultEntry } from '../types/trendpilot';

export interface FormatPerformance {
  format: string;
  count: number;
  totalViews: number;
  totalClicks: number;
  avgEngagementRate: number;
  avgScore: number;
  verdict: 'Winning' | 'Steady' | 'Underperforming';
}

export interface ProductPerformance {
  productId?: number;
  productName: string;
  count: number;
  totalViews: number;
  totalClicks: number;
  totalConversions: number;
  avgEngagementRate: number;
  avgScore: number;
}

export interface WorkspaceLearningSummary {
  totalLogged: number;
  totalViews: number;
  totalClicks: number;
  totalConversions: number;
  avgEngagementRate: number;
  formatStats: FormatPerformance[];
  productStats: ProductPerformance[];
  topFormat?: FormatPerformance;
  topProduct?: ProductPerformance;
  recommendations: string[];
  recentTakeaways: string[];
}

export function computeEngagementRate(entry: ResultEntry): number {
  const views = Math.max(0, entry.views);
  if (views === 0) return 0;
  const interactions =
    Math.max(0, entry.likes) +
    Math.max(0, entry.comments) * 2 +
    Math.max(0, entry.shares) * 3;
  return Number(((interactions / views) * 100).toFixed(2));
}

export function scoreResultEntry(entry: ResultEntry): number {
  const engagement = computeEngagementRate(entry);
  const clicks = Math.max(0, entry.clicks || 0);
  const conversions = Math.max(0, entry.conversions || 0);

  let base = Math.min(55, engagement * 6);
  if (entry.views >= 1000) base += 15;
  else if (entry.views >= 250) base += 8;
  else if (entry.views > 0) base += 3;

  base += Math.min(18, clicks * 2);
  base += Math.min(15, conversions * 5);

  if (entry.outcomeRating === 'strong') base += 12;
  else if (entry.outcomeRating === 'weak') base -= 10;

  return Math.max(0, Math.min(100, Math.round(base)));
}

export function buildWorkspaceLearningSummary(
  results: ResultEntry[]
): WorkspaceLearningSummary {
  if (results.length === 0) {
    return {
      totalLogged: 0,
      totalViews: 0,
      totalClicks: 0,
      totalConversions: 0,
      avgEngagementRate: 0,
      formatStats: [],
      productStats: [],
      recommendations: [],
      recentTakeaways: [],
    };
  }

  let totalViews = 0;
  let totalClicks = 0;
  let totalConversions = 0;
  let engagementSum = 0;

  const formatMap = new Map<
    string,
    {
      count: number;
      views: number;
      clicks: number;
      engSum: number;
      scoreSum: number;
    }
  >();

  const productMap = new Map<
    string,
    {
      productId?: number;
      productName: string;
      count: number;
      views: number;
      clicks: number;
      conversions: number;
      engSum: number;
      scoreSum: number;
    }
  >();

  const recentTakeaways: string[] = [];

  for (const r of results) {
    const views = Math.max(0, r.views);
    const clicks = Math.max(0, r.clicks || 0);
    const conversions = Math.max(0, r.conversions || 0);
    const eng = computeEngagementRate(r);
    const score = scoreResultEntry(r);

    totalViews += views;
    totalClicks += clicks;
    totalConversions += conversions;
    engagementSum += eng;

    if (r.format) {
      const existing = formatMap.get(r.format) || {
        count: 0,
        views: 0,
        clicks: 0,
        engSum: 0,
        scoreSum: 0,
      };
      existing.count += 1;
      existing.views += views;
      existing.clicks += clicks;
      existing.engSum += eng;
      existing.scoreSum += score;
      formatMap.set(r.format, existing);
    }

    if (r.productName) {
      const key = r.productId ? `id:${r.productId}` : `name:${r.productName.toLowerCase()}`;
      const existing = productMap.get(key) || {
        productId: r.productId,
        productName: r.productName,
        count: 0,
        views: 0,
        clicks: 0,
        conversions: 0,
        engSum: 0,
        scoreSum: 0,
      };
      existing.count += 1;
      existing.views += views;
      existing.clicks += clicks;
      existing.conversions += conversions;
      existing.engSum += eng;
      existing.scoreSum += score;
      productMap.set(key, existing);
    }

    const takeaway = r.keyTakeaway?.trim() || r.notes?.trim();
    if (takeaway && recentTakeaways.length < 4) {
      recentTakeaways.push(`${r.name}: ${takeaway}`);
    }
  }

  const avgEngagementRate = Number((engagementSum / results.length).toFixed(2));
  const avgWorkspaceScore =
    results.reduce((sum, r) => sum + scoreResultEntry(r), 0) / results.length;

  const formatStats: FormatPerformance[] = Array.from(formatMap.entries())
    .map(([format, agg]) => {
      const avgEng = Number((agg.engSum / agg.count).toFixed(2));
      const avgScore = Math.round(agg.scoreSum / agg.count);
      const verdict: FormatPerformance['verdict'] =
        avgScore >= Math.max(55, avgWorkspaceScore + 5)
          ? 'Winning'
          : avgScore < Math.max(35, avgWorkspaceScore - 10)
            ? 'Underperforming'
            : 'Steady';
      return {
        format,
        count: agg.count,
        totalViews: agg.views,
        totalClicks: agg.clicks,
        avgEngagementRate: avgEng,
        avgScore,
        verdict,
      };
    })
    .sort((a, b) => b.avgScore - a.avgScore);

  const productStats: ProductPerformance[] = Array.from(productMap.values())
    .map((agg) => ({
      productId: agg.productId,
      productName: agg.productName,
      count: agg.count,
      totalViews: agg.views,
      totalClicks: agg.clicks,
      totalConversions: agg.conversions,
      avgEngagementRate: Number((agg.engSum / agg.count).toFixed(2)),
      avgScore: Math.round(agg.scoreSum / agg.count),
    }))
    .sort((a, b) => b.avgScore - a.avgScore);

  const topFormat = formatStats[0];
  const topProduct = productStats[0];
  const recommendations: string[] = [];

  if (topFormat) {
    recommendations.push(
      `"${topFormat.format}" is your top-performing format (${topFormat.avgEngagementRate}% weighted engagement across ${topFormat.count} ${topFormat.count === 1 ? 'post' : 'posts'}).`
    );
  }
  if (topProduct) {
    recommendations.push(
      `${topProduct.productName} leads product interest with ${topProduct.totalViews.toLocaleString()} views${topProduct.totalClicks > 0 ? ` and ${topProduct.totalClicks} link clicks` : ''}.`
    );
  }
  const laggingFormat = formatStats.find((f) => f.verdict === 'Underperforming');
  if (laggingFormat && laggingFormat.format !== topFormat?.format) {
    recommendations.push(
      `Consider refreshing your opening hook when using "${laggingFormat.format}" (lower response rate so far).`
    );
  }
  if (totalClicks > 0 && recommendations.length < 3) {
    recommendations.push(
      `Logged campaigns have generated ${totalClicks} affiliate/destination link clicks${totalConversions > 0 ? ` and ${totalConversions} conversions` : ''}.`
    );
  }

  return {
    totalLogged: results.length,
    totalViews,
    totalClicks,
    totalConversions,
    avgEngagementRate,
    formatStats,
    productStats,
    topFormat,
    topProduct,
    recommendations,
    recentTakeaways,
  };
}

export function formatLearningContextForAgent(
  summary: WorkspaceLearningSummary,
  selectedProductId?: number,
  selectedFormat?: string
): string[] {
  if (summary.totalLogged === 0) return [];
  const lines: string[] = [
    `Workspace logged ${summary.totalLogged} past campaign outcomes (avg weighted engagement ${summary.avgEngagementRate}%).`,
  ];

  if (summary.topFormat) {
    lines.push(
      `Top format so far: ${summary.topFormat.format} (score ${summary.topFormat.avgScore}/100, ${summary.topFormat.avgEngagementRate}% engagement).`
    );
  }

  if (selectedFormat) {
    const matchFmt = summary.formatStats.find((f) => f.format === selectedFormat);
    if (matchFmt) {
      lines.push(
        `Historical result for "${selectedFormat}": ${matchFmt.verdict} (${matchFmt.count} posts, ${matchFmt.avgEngagementRate}% avg engagement).`
      );
    }
  }

  if (selectedProductId) {
    const matchProd = summary.productStats.find((p) => p.productId === selectedProductId);
    if (matchProd) {
      lines.push(
        `Historical result for this product (${matchProd.productName}): ${matchProd.totalViews} views, ${matchProd.totalClicks} link clicks, ${matchProd.totalConversions} conversions.`
      );
    }
  }

  for (const takeaway of summary.recentTakeaways.slice(0, 2)) {
    lines.push(`Owner takeaway: ${takeaway}`);
  }

  return lines;
}
