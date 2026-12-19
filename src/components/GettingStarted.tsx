import { CheckCircle2, Circle } from 'lucide-react';
import { useT, type TKey } from '../i18n';
import type { NavSection } from '../types/trendpilot';
import type { GuideStep } from '../utils/onboarding';

interface GettingStartedProps {
  steps: GuideStep[];
  onNavigate: (page: NavSection) => void;
  onMarkDone: (id: GuideStep['id']) => void;
  onHide: () => void;
}

export function GettingStarted({ steps, onNavigate, onMarkDone, onHide }: GettingStartedProps) {
  const t = useT();
  const doneCount = steps.filter((s) => s.done).length;
  const allDone = doneCount === steps.length;
  const firstOpen = steps.find((s) => !s.done)?.id;

  return (
    <section
      aria-label={t('start.title')}
      className="rounded-xl border border-teal-500/30 bg-[#111927] p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold text-slate-50">{t('start.title')}</h3>
        <p className="text-xs text-slate-400 tabular-nums">
          {t('start.progress', { done: doneCount, total: steps.length })}
        </p>
      </div>
      <div
        className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-800"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={doneCount}
      >
        <div
          className="h-full rounded-full bg-teal-400 transition-all"
          style={{ width: `${(doneCount / steps.length) * 100}%` }}
        />
      </div>

      <ol className="mt-4 divide-y divide-slate-800/80">
        {steps.map((step) => (
          <li key={step.id} className="flex items-start gap-3 py-3">
            {step.done ? (
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-teal-400" aria-label={t('common.done')} />
            ) : (
              <Circle className="mt-0.5 h-5 w-5 shrink-0 text-slate-600" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1">
              <p className={`text-sm font-medium ${step.done ? 'text-slate-400 line-through' : 'text-slate-100'}`}>
                {t(`start.${step.id}.title` as TKey)}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-400">
                {t(`start.${step.id}.detail` as TKey)}
              </p>
            </div>
            {!step.done && (
              <div className="flex shrink-0 items-center gap-3">
                {step.manual && (
                  <button
                    type="button"
                    onClick={() => onMarkDone(step.id)}
                    className="text-xs text-slate-400 hover:text-slate-200"
                  >
                    {t('common.markDone')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate(step.target)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                    step.id === firstOpen
                      ? 'bg-teal-400 text-slate-950 hover:bg-teal-300'
                      : 'border border-slate-700 text-slate-200 hover:border-slate-600'
                  }`}
                >
                  {t('common.open')}
                </button>
              </div>
            )}
          </li>
        ))}
      </ol>

      <div className="mt-3 flex items-center justify-between gap-3">
        {allDone ? <p className="text-xs text-teal-300">{t('start.allDone')}</p> : <span />}
        <button type="button" onClick={onHide} className="text-xs text-slate-500 hover:text-slate-300">
          {t('start.hide')}
        </button>
      </div>
    </section>
  );
}
