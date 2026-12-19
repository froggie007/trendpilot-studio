import { useMemo, useState } from 'react';
import { CalendarCheck, Shuffle, X } from 'lucide-react';
import { LANGUAGES, useLang, useT, type Lang } from '../i18n';
import { generateAgentDraft } from '../services/agentClient';
import type { CampaignDraft, NavSection, WorkspaceData } from '../types/trendpilot';
import { polishDrafts } from '../utils/routinePolish';
import { localIso } from '../utils/schedule';
import { buildRoutineDraft, planWeek } from '../utils/weeklyRoutine';

interface WeeklyRoutineProps {
  workspace: WorkspaceData;
  onCreateCampaign: (draft: Omit<CampaignDraft, 'id'>) => CampaignDraft;
  onNavigate: (page: NavSection) => void;
}

export function WeeklyRoutine({ workspace, onCreateCampaign, onNavigate }: WeeklyRoutineProps) {
  const t = useT();
  const uiLang = useLang();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(3);
  const [seed, setSeed] = useState(0);
  const [postLang, setPostLang] = useState<Lang>(uiLang);
  const [polish, setPolish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ created: number; skipped?: string } | null>(null);

  const plan = useMemo(
    () => (open ? planWeek(workspace, count, localIso(new Date()), seed) : []),
    [open, workspace, count, seed]
  );

  const close = () => {
    setOpen(false);
    setResult(null);
    setBusy(false);
  };

  const create = async () => {
    if (busy || plan.length === 0) return;
    setBusy(true);
    const now = new Date();
    let drafts = plan.flatMap((slot) => {
      const product = workspace.products.find((p) => p.id === slot.productId);
      return product ? [buildRoutineDraft(slot, product, workspace.business, postLang, now)] : [];
    });

    let skipped: string | undefined;
    if (polish) {
      const outcome = await polishDrafts(
        drafts,
        workspace.products,
        {
          name: workspace.business.name,
          market: workspace.business.market,
          category: workspace.business.category,
          audience: workspace.business.audience,
          affiliateUrl: workspace.business.affiliateUrl,
          affiliateParam: workspace.business.affiliateParam,
        },
        generateAgentDraft,
        postLang
      );
      drafts = outcome.drafts;
      skipped = outcome.skippedReason;
    }

    [...drafts].reverse().forEach((draft) => onCreateCampaign(draft));
    setResult({ created: drafts.length, skipped });
    setBusy(false);
  };

  const selectClass =
    'rounded-lg border border-slate-700 bg-[#0b111b] px-2.5 py-1.5 text-xs text-slate-100 focus:border-teal-400 focus:outline-none';

  return (
    <>
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#111927] px-5 py-4">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-slate-100">{t('routine.card.title')}</p>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-400">{t('routine.card.body')}</p>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex shrink-0 items-center gap-2 rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-300"
        >
          <CalendarCheck className="h-4 w-4" />
          {t('routine.card.button')}
        </button>
      </section>

      {open && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center overflow-y-auto bg-black/70 p-4 sm:items-center">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="routine-title"
            className="w-full max-w-lg rounded-xl border border-slate-800 bg-[#111927] p-6 text-slate-200"
          >
            <div className="flex items-start justify-between gap-4">
              <h2 id="routine-title" className="text-lg font-semibold text-slate-50">
                {t('routine.title')}
              </h2>
              <button
                type="button"
                onClick={close}
                aria-label={t('routine.close')}
                className="text-slate-500 hover:text-slate-300"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {workspace.products.length === 0 ? (
              <div className="mt-4 space-y-4 text-sm">
                <p className="text-slate-300">{t('routine.noProducts')}</p>
                <button
                  type="button"
                  onClick={() => {
                    close();
                    onNavigate('business');
                  }}
                  className="rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-300"
                >
                  {t('routine.addProduct')}
                </button>
              </div>
            ) : result ? (
              <div className="mt-4 space-y-4 text-sm">
                <p className="text-teal-300">{t('routine.done', { count: result.created })}</p>
                {result.skipped && (
                  <p className="text-amber-300">{t('routine.aiSkipped', { reason: result.skipped })}</p>
                )}
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      onNavigate('approval');
                    }}
                    className="rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-300"
                  >
                    {t('routine.review')}
                  </button>
                  <button
                    type="button"
                    onClick={close}
                    className="rounded-lg border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:border-slate-600"
                  >
                    {t('routine.close')}
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    {t('routine.count')}
                    <select
                      value={count}
                      onChange={(e) => setCount(Number(e.target.value))}
                      className={selectClass}
                    >
                      {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                        <option key={n} value={n}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-300">
                    {t('routine.language')}
                    <select
                      value={postLang}
                      onChange={(e) => setPostLang(e.target.value as Lang)}
                      className={selectClass}
                    >
                      {LANGUAGES.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div>
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                      {t('routine.preview')}
                    </p>
                    <button
                      type="button"
                      onClick={() => setSeed((s) => s + 1)}
                      className="inline-flex items-center gap-1.5 text-xs text-teal-300 hover:text-teal-200"
                    >
                      <Shuffle className="h-3.5 w-3.5" />
                      {t('routine.shuffle')}
                    </button>
                  </div>
                  <ul className="mt-2 divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0b111b]">
                    {plan.map((slot, i) => (
                      <li key={`${slot.scheduledFor}-${i}`} className="px-4 py-2.5 text-xs">
                        <span className="font-mono-tabular text-slate-300">{slot.scheduledFor}</span>
                        <span className="mx-2 rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
                          {slot.platform}
                        </span>
                        <span className="font-medium text-slate-100">{slot.productName}</span>
                        <span className="text-slate-500"> · {slot.format}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <label className="flex items-start gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={polish}
                    onChange={(e) => setPolish(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-teal-400"
                  />
                  <span>
                    {t('routine.ai')}
                    <span className="mt-0.5 block text-slate-500">
                      {t('routine.aiHint', { count: plan.length })}
                    </span>
                  </span>
                </label>

                <button
                  type="button"
                  onClick={() => void create()}
                  disabled={busy || plan.length === 0}
                  className="rounded-lg bg-teal-400 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-teal-300 disabled:opacity-60"
                >
                  {busy ? t('routine.creating') : t('routine.create')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
