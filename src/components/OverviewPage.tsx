import { ArrowRight, CheckCircle2, Globe, Plus } from 'lucide-react';
import { GettingStarted } from './GettingStarted';
import { WeeklyRoutine } from './WeeklyRoutine';
import { useT } from '../i18n';
import { computeGuideSteps, type OnboardingState } from '../utils/onboarding';
import {
  dueCount,
  groupSchedule,
  loadPostedIds,
  localIso,
  requestCalendarTab,
} from '../utils/schedule';
import type { CampaignDraft, NavSection, WorkspaceData } from '../types/trendpilot';
import { buildWorkspaceLearningSummary } from '../utils/learningEngine';
import { buildOpportunityFeed } from '../utils/opportunityEngine';

interface OverviewPageProps {
  workspace: WorkspaceData;
  onNavigate: (page: NavSection) => void;
  onCreateCampaign: (draft: Omit<CampaignDraft, 'id'>) => CampaignDraft;
  onboarding: OnboardingState;
  onUpdateOnboarding: (patch: Partial<OnboardingState>) => void;
}

export function OverviewPage({
  workspace,
  onNavigate,
  onCreateCampaign,
  onboarding,
  onUpdateOnboarding,
}: OverviewPageProps) {
  const t = useT();
  const guideSteps = computeGuideSteps(workspace, onboarding.leadStepDone);
  const dueNow = dueCount(
    groupSchedule(workspace.campaigns, loadPostedIds(), localIso(new Date()))
  );
  const pendingCampaigns = workspace.campaigns.filter((c) => c.status === 'Pending review');
  const approvedProducts = workspace.products.filter((p) => p.approvedForMarketing);
  const recentCampaign = workspace.campaigns[0];
  const topOpportunity = buildOpportunityFeed(
    workspace.trends,
    workspace.products,
    workspace.business,
    workspace.results
  )[0];
  const learningSummary = buildWorkspaceLearningSummary(workspace.results);

  const metrics = [
    { label: t('metric.products'), value: workspace.products.length },
    { label: t('metric.ready'), value: approvedProducts.length },
    { label: t('metric.drafts'), value: workspace.campaigns.length },
    { label: t('metric.waiting'), value: pendingCampaigns.length },
  ];

  const workflowSteps = [
    { step: '01', title: t('home.step1.title'), detail: t('home.step1.detail'), target: 'business' as NavSection },
    { step: '02', title: t('home.step2.title'), detail: t('home.step2.detail'), target: 'trends' as NavSection },
    { step: '03', title: t('home.step3.title'), detail: t('home.step3.detail'), target: 'studio' as NavSection },
    { step: '04', title: t('home.step4.title'), detail: t('home.step4.detail'), target: 'approval' as NavSection },
  ];

  return (
    <div className="space-y-8">
      {!onboarding.guideHidden && (
        <GettingStarted
          steps={guideSteps}
          onNavigate={onNavigate}
          onMarkDone={(id) => id === 's5' && onUpdateOnboarding({ leadStepDone: true })}
          onHide={() => onUpdateOnboarding({ guideHidden: true })}
        />
      )}
      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6 lg:p-8">
        <p className="text-xs font-medium text-teal-400">
          {workspace.business.name || t('nav.home')}{workspace.business.market ? ` · ${workspace.business.market}` : ''}
        </p>
        <h2 className="mt-2 max-w-2xl text-2xl font-bold tracking-tight text-slate-50 lg:text-3xl">
          {t('hero.title')}
        </h2>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-300">
          {t('hero.body')}
        </p>
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('importer')}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 whitespace-nowrap shrink-0"
          >
            <Globe className="h-4 w-4" />
            {t('cta.import')}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('studio')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900/60 px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-slate-600 hover:text-white whitespace-nowrap shrink-0"
          >
            <Plus className="h-4 w-4" />
            {t('cta.create')}
          </button>
        </div>
      </section>

      <WeeklyRoutine
        workspace={workspace}
        onCreateCampaign={onCreateCampaign}
        onNavigate={onNavigate}
      />

      <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#111927] px-5 py-4">
        <div>
          <p className="text-sm font-semibold text-slate-100">{t('plan.card.title')}</p>
          <p className={`mt-0.5 text-xs ${dueNow > 0 ? 'text-teal-300' : 'text-slate-400'}`}>
            {dueNow > 0 ? t('plan.card.some', { count: dueNow }) : t('plan.card.none')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            requestCalendarTab();
            onNavigate('approval');
          }}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap"
        >
          {t('plan.card.open')}
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </section>

      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {metrics.map((m) => (
          <div
            key={m.label}
            className="rounded-xl border border-slate-800 bg-[#111927] p-5"
          >
            <p className="text-xs text-slate-400">{m.label}</p>
            <p className="mt-2 text-2xl font-bold text-slate-50 tabular-nums">{m.value}</p>
          </div>
        ))}
      </section>

      <section className="grid gap-6 lg:grid-cols-12">
        <div className="rounded-xl border border-slate-800 bg-[#111927] p-6 lg:col-span-7">
          <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <h3 className="text-base font-semibold text-slate-100">{t('home.recent')}</h3>
            <button
              type="button"
              onClick={() => onNavigate('approval')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
            >
              {t('nav.approval')}
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>

          {recentCampaign ? (
            <div className="mt-5 space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h4 className="text-base font-semibold text-slate-100">
                  {recentCampaign.brand} · {recentCampaign.product}
                </h4>
                <span
                  className={`text-xs font-medium ${
                    recentCampaign.status === 'Approved for manual publishing'
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}
                >
                  {recentCampaign.status === 'Approved for manual publishing'
                    ? t('status.approved')
                    : t('status.pending')}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                {recentCampaign.format} · {recentCampaign.goal} · {recentCampaign.created}
              </p>
              <div className="border-t border-slate-800/80 pt-3">
                <p className="text-xs font-medium text-slate-400">{t('home.hook')}</p>
                <p className="mt-1 text-sm text-slate-200">{recentCampaign.hook}</p>
              </div>
              <div className="border-t border-slate-800/80 pt-3">
                <p className="text-xs font-medium text-slate-400">{t('home.caption')}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-300">
                  {recentCampaign.caption}
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-8 text-center">
              <p className="text-sm text-slate-400">{t('home.noDrafts')}</p>
              <button
                type="button"
                onClick={() => onNavigate('studio')}
                className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 hover:text-white"
              >
                {t('home.buildFirst')}
              </button>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#111927] p-6 lg:col-span-5">
          <div className="flex items-center justify-between gap-4 border-b border-slate-800 pb-4">
            <h3 className="text-base font-semibold text-slate-100">{t('home.workflow')}</h3>
            <span className="text-xs text-slate-500">{t('home.workflowTag')}</span>
          </div>

          <div className="divide-y divide-slate-800/80">
            {workflowSteps.map((item) => (
              <div key={item.step} className="py-4 first:pt-4 last:pb-0">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium text-slate-100">
                      <span className="mr-2 font-mono-tabular text-xs text-slate-500">
                        {item.step}.
                      </span>
                      {item.title}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">{item.detail}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate(item.target)}
                    className="mt-0.5 text-xs font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
                  >
                    {t('common.open')}
                  </button>
                </div>
              </div>
            ))}
          </div>

          {topOpportunity && (
            <div className="mt-5 flex items-start justify-between gap-3 border-t border-slate-800 pt-4 text-xs">
              <div>
                <p className="font-medium text-teal-400">
                  {t('home.topOpp', { score: topOpportunity.score, product: topOpportunity.product.name })}
                </p>
                <p className="mt-1 text-slate-300">{topOpportunity.trend.name}</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('trends')}
                className="text-xs font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
              >
                {t('home.view')}
              </button>
            </div>
          )}

          {learningSummary.totalLogged > 0 && learningSummary.recommendations[0] && (
            <div className="mt-5 flex items-start justify-between gap-3 border-t border-slate-800 pt-4 text-xs">
              <div>
                <p className="font-medium text-emerald-400">
                  {t('home.learning', { count: learningSummary.totalLogged })}
                </p>
                <p className="mt-1 text-slate-300">{learningSummary.recommendations[0]}</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('results')}
                className="text-xs font-medium text-teal-400 hover:text-teal-300 whitespace-nowrap shrink-0"
              >
                {t('nav.results')}
              </button>
            </div>
          )}

          {workspace.importJobs.length > 0 && (
            <div className="mt-5 flex items-center gap-2 border-t border-slate-800 pt-4 text-xs text-slate-400">
              <CheckCircle2 className="h-4 w-4 text-teal-400 shrink-0" />
              <span>
                {t('home.lastImport', {
                  origin: workspace.importJobs[0].origin,
                  pages: workspace.importJobs[0].pagesScanned,
                })}
              </span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
