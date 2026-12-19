import { useMemo, useState } from 'react';
import { Bell, CalendarPlus, Check, Copy } from 'lucide-react';
import { useT, type TKey } from '../i18n';
import type { CampaignDraft } from '../types/trendpilot';
import {
  buildIcs,
  buildPostText,
  groupSchedule,
  loadPostedIds,
  loadReminderTime,
  localIso,
  normalizeTime,
  savePostedIds,
  saveReminderTime,
} from '../utils/schedule';

interface UpcomingPostsProps {
  campaigns: CampaignDraft[];
  calendarName: string;
  onUpdateCampaign: (updated: CampaignDraft) => void;
}

type GroupKey = 'overdue' | 'today' | 'next' | 'needsApproval';

const GROUP_ORDER: GroupKey[] = ['overdue', 'today', 'next', 'needsApproval'];

export function UpcomingPosts({ campaigns, calendarName, onUpdateCampaign }: UpcomingPostsProps) {
  const t = useT();
  const [postedIds, setPostedIds] = useState<Set<number>>(loadPostedIds);
  const [remindTime, setRemindTime] = useState(loadReminderTime);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
  );

  const groups = useMemo(
    () => groupSchedule(campaigns, postedIds, localIso(new Date())),
    [campaigns, postedIds]
  );
  const total = GROUP_ORDER.reduce((sum, key) => sum + groups[key].length, 0);

  const markPosted = (id: number) => {
    const next = new Set(postedIds);
    next.add(id);
    setPostedIds(next);
    savePostedIds(next);
  };

  const copyPost = async (c: CampaignDraft) => {
    try {
      await navigator.clipboard.writeText(buildPostText(c));
      setCopiedId(c.id);
      setTimeout(() => setCopiedId((cur) => (cur === c.id ? null : cur)), 2000);
    } catch {
      setCopiedId(null);
    }
  };

  const downloadCalendar = () => {
    const ics = buildIcs(campaigns, {
      now: new Date(),
      time: remindTime,
      calendarName,
      postedIds,
    });
    const href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = href;
    a.download = 'trendpilot-posts.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const enableReminders = async () => {
    if (typeof Notification === 'undefined') return;
    setPermission(await Notification.requestPermission());
  };

  const changeTime = (value: string) => {
    const normalized = normalizeTime(value);
    setRemindTime(normalized);
    saveReminderTime(normalized);
  };

  return (
    <section aria-label={t('plan.title')} className="rounded-xl border border-slate-800 bg-[#111927] p-6">
      <h3 className="text-base font-semibold text-slate-100">{t('plan.title')}</h3>

      {total === 0 ? (
        <p className="mt-3 text-sm text-slate-400">{t('plan.empty')}</p>
      ) : (
        <div className="mt-4 space-y-5">
          {GROUP_ORDER.filter((key) => groups[key].length > 0).map((key) => (
            <div key={key}>
              <p
                className={`text-xs font-semibold uppercase tracking-wide ${
                  key === 'overdue' ? 'text-red-300' : key === 'today' ? 'text-teal-300' : 'text-slate-400'
                }`}
              >
                {t(`plan.${key}` as TKey)} ({groups[key].length})
              </p>
              <ul className="mt-2 divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0b111b]">
                {groups[key].map((c) => (
                  <li key={c.id} className="space-y-2 px-4 py-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono-tabular text-slate-300">{c.scheduledFor}</span>
                      {c.platform && (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">{c.platform}</span>
                      )}
                      <span className="font-medium text-slate-100">{c.product || c.hook}</span>
                    </div>
                    {(c.caption || c.hook) && (
                      <p className="line-clamp-2 text-xs leading-relaxed text-slate-400">
                        {c.caption || c.hook}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      {key !== 'needsApproval' && (
                        <>
                          <button
                            type="button"
                            onClick={() => markPosted(c.id)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-teal-300"
                          >
                            <Check className="h-3.5 w-3.5" />
                            {t('plan.markPosted')}
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyPost(c)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
                          >
                            <Copy className="h-3.5 w-3.5" />
                            {copiedId === c.id ? t('plan.copied') : t('plan.copy')}
                          </button>
                        </>
                      )}
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                        {t('plan.changeDate')}
                        <input
                          type="date"
                          value={c.scheduledFor || ''}
                          onChange={(e) =>
                            onUpdateCampaign({ ...c, scheduledFor: e.target.value || undefined })
                          }
                          className="rounded-lg border border-slate-700 bg-[#0b111b] px-2 py-1 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      <div className="mt-5 space-y-3 border-t border-slate-800 pt-4">
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-300">
            {t('plan.remindAt')}
            <input
              type="time"
              value={remindTime}
              onChange={(e) => changeTime(e.target.value)}
              className="rounded-lg border border-slate-700 bg-[#0b111b] px-2 py-1 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
            />
          </label>
          <button
            type="button"
            onClick={downloadCalendar}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/40 px-3 py-1.5 text-xs font-medium text-teal-300 hover:border-teal-400"
          >
            <CalendarPlus className="h-3.5 w-3.5" />
            {t('plan.calendar')}
          </button>
          {permission === 'default' && (
            <button
              type="button"
              onClick={() => void enableReminders()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
            >
              <Bell className="h-3.5 w-3.5" />
              {t('plan.remindersOn')}
            </button>
          )}
        </div>
        <p className="text-xs leading-relaxed text-slate-500">{t('plan.calendarHint')}</p>
        {permission === 'granted' && <p className="text-xs text-teal-300">{t('plan.remindersEnabled')}</p>}
        {permission === 'denied' && <p className="text-xs text-amber-300">{t('plan.remindersBlocked')}</p>}
        {permission !== 'unsupported' && (
          <p className="text-xs leading-relaxed text-slate-500">{t('plan.remindersNote')}</p>
        )}
      </div>
    </section>
  );
}
