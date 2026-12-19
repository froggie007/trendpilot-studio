import { UpcomingPosts } from './UpcomingPosts';
import { clearCalendarTab, peekCalendarTab } from '../utils/schedule';
import { useEffect, useMemo, useState } from 'react';
import { translateDefault, useLang, useT } from '../i18n';
import type { ChangeEvent } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileJson,
  Link2,
  Pencil,
  Share2,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import { MediaPreview } from './MediaPreview';
import {
  downloadCampaignMedia,
  exportMacroPublishPack,
  formatPostText,
  PLATFORM_UPLOAD_TARGETS,
  shareCampaignNatively,
  storeUploadedMediaFile,
} from '../services/mediaPublishClient';
import { createTrackedLink } from '../services/trafficClient';
import { speakWithDeviceVoice, stopAllVoicePlayback } from '../services/voiceClient';
import { mediaRepo } from '../storage/mediaRepository';
import type { CampaignDraft, ProductRecord } from '../types/trendpilot';
import { evaluateClaimRestrictions } from '../utils/claimCheck';

interface ApprovalQueuePageProps {
  campaigns: CampaignDraft[];
  products: ProductRecord[];
  businessName: string;
  onApproveCampaign: (id: number) => void;
  onUpdateCampaign: (updated: CampaignDraft) => void;
  onDeleteCampaign: (id: number) => void;
}

export function ApprovalQueuePage({
  campaigns,
  products,
  businessName,
  onApproveCampaign,
  onUpdateCampaign,
  onDeleteCampaign,
}: ApprovalQueuePageProps) {
  const t = useT();
  const lang = useLang();
  const tx = (value: string) => translateDefault(lang, value);
  const statusLabel = (status: string) =>
    status === 'Approved for manual publishing' ? t('status.approved') : t('status.pending');
  const [filter, setFilter] = useState<'pending' | 'approved' | 'calendar' | 'all'>(() =>
    peekCalendarTab() ? 'calendar' : 'pending'
  );
  useEffect(() => {
    clearCalendarTab();
  }, []);
  const [calendarMonth, setCalendarMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [speakingId, setSpeakingId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editHook, setEditHook] = useState('');
  const [editScript, setEditScript] = useState('');
  const [editCaption, setEditCaption] = useState('');
  const [editHashtags, setEditHashtags] = useState('');
  const [attachingId, setAttachingId] = useState<number | null>(null);
  const [creatingLinkId, setCreatingLinkId] = useState<number | null>(null);
  const [shareNotice, setShareNotice] = useState<Record<number, string>>({});
  const [mediaErrorMap, setMediaErrorMap] = useState<Record<number, string>>({});

  const visibleCampaigns = campaigns.filter((c) => {
    if (filter === 'pending') return c.status === 'Pending review';
    if (filter === 'approved') return c.status === 'Approved for manual publishing';
    return true;
  });

  const scheduledByDate = useMemo(() => {
    const map = new Map<string, CampaignDraft[]>();
    for (const c of campaigns) {
      if (!c.scheduledFor) continue;
      const list = map.get(c.scheduledFor) || [];
      list.push(c);
      map.set(c.scheduledFor, list);
    }
    return map;
  }, [campaigns]);

  const unscheduledCampaigns = useMemo(
    () => campaigns.filter((c) => !c.scheduledFor),
    [campaigns]
  );

  const calendarDays = useMemo(() => {
    const year = calendarMonth.getFullYear();
    const month = calendarMonth.getMonth();
    const firstWeekday = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ iso: string | null; day: number | null }> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ iso: null, day: null });
    }
    for (let d = 1; d <= totalDays; d++) {
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(d).padStart(2, '0');
      cells.push({ iso: `${year}-${mm}-${dd}`, day: d });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ iso: null, day: null });
    }
    return cells;
  }, [calendarMonth]);

  const todayIso = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }, []);

  const setCardNotice = (id: number, message: string) => {
    setShareNotice((prev) => ({ ...prev, [id]: message }));
    setTimeout(() => {
      setShareNotice((prev) => {
        if (prev[id] !== message) return prev;
        const copy = { ...prev };
        delete copy[id];
        return copy;
      });
    }, 3500);
  };

  const handleCopy = (c: CampaignDraft) => {
    const text = [c.hook, c.script, c.caption, c.hashtags].join('\n\n');
    navigator.clipboard.writeText(text).then(() => {
      setCopiedId(c.id);
      setTimeout(() => setCopiedId(null), 2000);
    });
  };

  const handleAttachMedia = async (c: CampaignDraft, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAttachingId(c.id);
    setMediaErrorMap((prev) => ({ ...prev, [c.id]: '' }));
    try {
      const nextMedia = await storeUploadedMediaFile(file);
      if (c.media?.mediaId) {
        void mediaRepo.deleteMedia(c.media.mediaId);
      }
      onUpdateCampaign({ ...c, media: nextMedia });
      setCardNotice(c.id, t('aq.n.attached', { name: nextMedia.fileName }));
    } catch (err) {
      setMediaErrorMap((prev) => ({
        ...prev,
        [c.id]: err instanceof Error ? err.message : t('aq.n.attachFail'),
      }));
    } finally {
      setAttachingId(null);
    }
  };

  const handleRemoveMedia = (c: CampaignDraft) => {
    if (c.media?.mediaId) {
      void mediaRepo.deleteMedia(c.media.mediaId);
    }
    onUpdateCampaign({ ...c, media: undefined });
  };

  const handleNativeShare = async (c: CampaignDraft) => {
    const result = await shareCampaignNatively(c);
    if (result === 'shared_with_media') {
      setCardNotice(c.id, t('aq.n.sharedMedia'));
    } else if (result === 'shared_text') {
      setCardNotice(c.id, t('aq.n.sharedText'));
    } else if (result === 'copied_only') {
      setCardNotice(c.id, t('aq.n.copiedPaste'));
    }
  };

  const handleAssistedPostClick = (c: CampaignDraft, label: string) => {
    const text = formatPostText(c);
    navigator.clipboard?.writeText(text).catch(() => {});
    setCardNotice(c.id, t('aq.n.copiedPasteIn', { name: label.replace('Open ', '') }));
  };

  const handleDownloadMedia = async (c: CampaignDraft) => {
    if (!c.media) return;
    const ok = await downloadCampaignMedia(c.media);
    if (!ok) {
      setMediaErrorMap((prev) => ({
        ...prev,
        [c.id]: t('aq.n.mediaLocal'),
      }));
    }
  };

  const startEditing = (c: CampaignDraft) => {
    setEditingId(c.id);
    setEditHook(c.hook);
    setEditScript(c.script);
    setEditCaption(c.caption);
    setEditHashtags(c.hashtags);
  };

  const saveEdit = (c: CampaignDraft) => {
    const linkedProduct = c.productId
      ? products.find((p) => p.id === c.productId)
      : products.find((p) => p.name.toLowerCase() === c.product.toLowerCase());
    const claimNotices = evaluateClaimRestrictions(
      `${c.conceptSummary || ''}\n${editHook}\n${editScript}\n${editCaption}\n${editHashtags}`,
      linkedProduct?.limits
    );

    onUpdateCampaign({
      ...c,
      hook: editHook.trim(),
      script: editScript.trim(),
      caption: editCaption.trim(),
      hashtags: editHashtags.trim(),
      claimNotices,
    });
    setEditingId(null);
  };

  const handleScheduleChange = (c: CampaignDraft, dateStr: string) => {
    onUpdateCampaign({
      ...c,
      scheduledFor: dateStr || undefined,
    });
    setCardNotice(
      c.id,
      dateStr ? t('aq.n.scheduled', { date: dateStr }) : t('aq.n.unscheduled')
    );
  };

  const handleCreateTrackedLink = async (c: CampaignDraft) => {
    if (!c.destinationUrl || creatingLinkId === c.id) return;
    setCreatingLinkId(c.id);
    try {
      const plat = c.platform || 'Multi-platform / Any';
      const utmSource = plat === 'Multi-platform / Any' ? 'social' : plat;
      const { link, shortUrl } = await createTrackedLink({
        destinationUrl: c.destinationUrl,
        label: `${c.product} — ${plat}`,
        campaignId: c.id,
        productId: c.productId,
        platform: plat,
        utmSource,
        utmMedium: c.format,
        utmCampaign: c.product,
      });
      onUpdateCampaign({
        ...c,
        trackedLinkCode: link.code,
        trackedShortUrl: shortUrl,
      });
      navigator.clipboard?.writeText(shortUrl).catch(() => {});
      setCardNotice(c.id, t('aq.n.linkCreated', { url: shortUrl }));
    } catch (err) {
      setCardNotice(
        c.id,
        err instanceof Error ? err.message : t('aq.n.linkFail')
      );
    } finally {
      setCreatingLinkId(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-100">{t('nav.approval')}</h2>
            <p className="mt-1 text-sm text-slate-400">
              {t('aq.subtitle')}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[#0b111b] p-1">
            {(
              [
                {
                  id: 'pending',
                  label: t('aq.tab.pending', { count: campaigns.filter((c) => c.status === 'Pending review').length }),
                },
                {
                  id: 'approved',
                  label: t('aq.tab.approved', { count: campaigns.filter((c) => c.status === 'Approved for manual publishing').length }),
                },
                {
                  id: 'calendar',
                  label: t('aq.tab.calendar', { count: campaigns.filter((c) => Boolean(c.scheduledFor)).length }),
                },
                { id: 'all', label: t('aq.tab.all', { count: campaigns.length }) },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  filter === tab.id
                    ? 'bg-slate-800 text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {filter === 'calendar' ? (
          <div className="mt-6 space-y-6">
            <UpcomingPosts
              campaigns={campaigns}
              calendarName={`${businessName || 'TrendPilot'} posts`}
              onUpdateCampaign={onUpdateCampaign}
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Calendar className="h-4 w-4 text-teal-400" />
                <h3 className="text-base font-semibold text-slate-100">
                  {calendarMonth.toLocaleString(lang, { month: 'long', year: 'numeric' })}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setCalendarMonth(
                      new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1)
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#0b111b] px-2.5 py-1.5 text-xs text-slate-200 hover:border-slate-600"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  {t('aq.prev')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    setCalendarMonth(new Date(now.getFullYear(), now.getMonth(), 1));
                  }}
                  className="rounded-lg border border-slate-700 bg-[#0b111b] px-3 py-1.5 text-xs text-slate-200 hover:border-slate-600"
                >
                  {t('plan.today')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCalendarMonth(
                      new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1)
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#0b111b] px-2.5 py-1.5 text-xs text-slate-200 hover:border-slate-600"
                >
                  {t('aq.next')}
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <div className="min-w-[720px]">
                <div className="grid grid-cols-7 border-b border-slate-800 pb-2 text-xs font-medium text-slate-400">
                  {Array.from({ length: 7 }, (_, i) =>
                    new Date(2023, 0, 1 + i).toLocaleDateString(lang, { weekday: 'short' })
                  ).map((wd) => (
                    <div key={wd} className="px-2">
                      {wd}
                    </div>
                  ))}
                </div>
                <div className="mt-2 grid grid-cols-7 gap-2">
                  {calendarDays.map((cell, idx) => {
                    if (!cell.iso || cell.day === null) {
                      return (
                        <div
                          key={`empty-${idx}`}
                          className="min-h-[104px] rounded-lg border border-slate-800/40 bg-[#0b111b]/40 p-2"
                        />
                      );
                    }
                    const items = scheduledByDate.get(cell.iso) || [];
                    const isToday = cell.iso === todayIso;
                    return (
                      <div
                        key={cell.iso}
                        className={`min-h-[104px] rounded-lg border p-2 ${
                          isToday
                            ? 'border-teal-500/60 bg-[#0b111b]'
                            : 'border-slate-800 bg-[#0b111b]'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className={`font-mono-tabular text-xs font-semibold ${
                              isToday ? 'text-teal-400' : 'text-slate-400'
                            }`}
                          >
                            {cell.day}
                          </span>
                          {items.length > 0 && (
                            <span className="font-mono-tabular text-[11px] text-slate-500">
                              {items.length}
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 space-y-1.5">
                          {items.map((c) => (
                            <div
                              key={c.id}
                              className="rounded border border-slate-800 bg-[#111927] px-2 py-1.5 text-[11px]"
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span
                                  className={`font-medium truncate ${
                                    c.status === 'Approved for manual publishing'
                                      ? 'text-emerald-400'
                                      : 'text-amber-300'
                                  }`}
                                >
                                  {c.product}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleScheduleChange(c, '')}
                                  title={t('aq.unschedule')}
                                  className="text-slate-500 hover:text-red-400 shrink-0"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </div>
                              <p className="truncate text-slate-400">
                                {tx(c.platform || c.format)}
                              </p>
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="border-t border-slate-800 pt-5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold text-slate-200">
                  {t('aq.unscheduled', { count: unscheduledCampaigns.length })}
                </h4>
                <span className="text-xs text-slate-400">
                  {t('aq.pickDate')}
                </span>
              </div>
              {unscheduledCampaigns.length === 0 ? (
                <p className="mt-3 text-xs text-slate-400">
                  {t('aq.allScheduled')}
                </p>
              ) : (
                <div className="mt-3 divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-[#0b111b]">
                  {unscheduledCampaigns.map((c) => (
                    <div
                      key={c.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-slate-100">
                          {c.product} · {tx(c.platform || c.format)}
                        </p>
                        <p className="mt-0.5 text-slate-400">
                          {statusLabel(c.status)} · {tx(c.goal)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="date"
                          value=""
                          onChange={(e) => handleScheduleChange(c, e.target.value)}
                          className="rounded-lg border border-slate-700/80 bg-[#111927] px-2.5 py-1.5 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setFilter('all')}
                          className="text-teal-400 hover:text-teal-300 whitespace-nowrap"
                        >
                          {t('aq.openDraft')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : visibleCampaigns.length === 0 ? (
          <div className="mt-6 rounded-lg border border-dashed border-slate-800 p-8 text-center">
            <p className="text-sm text-slate-400">
              {filter === 'pending'
                ? t('aq.emptyPending')
                : t('aq.emptyView')}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {visibleCampaigns.map((c) => {
              const isEditing = editingId === c.id;
              return (
                <article key={c.id} className="py-6 first:pt-5 last:pb-0">
                  <div className="flex flex-wrap items-baseline justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold text-slate-100">
                        {c.brand} · {c.product}
                      </h3>
                      <p className="mt-1 text-xs text-slate-400">
                        {c.generationMode === 'agent'
                          ? t('aq.mode.agent')
                          : c.generationMode === 'template'
                            ? t('aq.mode.template')
                            : t('aq.mode.studio')}{' '}
                        {c.platform ? `· ${tx(c.platform)} ` : ''}
                        · {tx(c.format)} · {tx(c.goal)}
                        {c.scheduledFor ? ` · ${t('aq.scheduledOn', { date: c.scheduledFor })}` : ''} · {c.created}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-xs text-slate-400">
                        <Calendar className="h-3.5 w-3.5 text-slate-500" />
                        <input
                          type="date"
                          value={c.scheduledFor || ''}
                          onChange={(e) => handleScheduleChange(c, e.target.value)}
                          aria-label={t('aq.scheduleAria', { name: c.product })}
                          className="rounded border border-slate-700/80 bg-[#0b111b] px-2 py-1 text-xs text-slate-200 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                      <span
                        className={`text-xs font-medium ${
                          c.status === 'Approved for manual publishing'
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                        }`}
                      >
                        {statusLabel(c.status)}
                      </span>
                    </div>
                  </div>

                  {c.claimNotices && c.claimNotices.length > 0 ? (
                    <div className="mt-4 rounded-lg border border-amber-800/60 bg-amber-950/30 p-3 text-xs text-amber-200">
                      <div className="flex items-center gap-1.5 font-medium">
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                        {t('aq.claimNotices')}
                      </div>
                      <ul className="mt-1.5 list-disc space-y-1 pl-5">
                        {c.claimNotices.map((n, i) => (
                          <li key={i}>{n}</li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div className="mt-3 flex items-center gap-1.5 text-xs text-emerald-400">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      {t('aq.claimClear')}
                    </div>
                  )}

                  {c.conceptSummary && (
                    <div className="mt-4 rounded-lg bg-[#0b111b] px-4 py-3 text-xs">
                      <p className="font-medium text-teal-400">{t('aq.concept')}</p>
                      <p className="mt-1 leading-relaxed text-slate-300">{c.conceptSummary}</p>
                    </div>
                  )}

                  <div className="mt-4 rounded-lg border border-slate-800/90 bg-[#0b111b] p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate-300">
                        {t('aq.attached')}
                      </span>
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-teal-400 hover:text-teal-300">
                          <Upload className="h-3.5 w-3.5" />
                          {attachingId === c.id
                            ? t('aq.saving')
                            : c.media
                              ? t('aq.replaceMedia')
                              : t('aq.attachMedia')}
                          <input
                            type="file"
                            accept="image/*,video/*"
                            onChange={(e) => handleAttachMedia(c, e)}
                            disabled={attachingId === c.id}
                            className="sr-only"
                          />
                        </label>
                        {c.media && (
                          <button
                            type="button"
                            onClick={() => handleRemoveMedia(c)}
                            className="text-xs text-slate-400 hover:text-red-400"
                          >
                            {t('aq.remove')}
                          </button>
                        )}
                      </div>
                    </div>

                    {mediaErrorMap[c.id] && (
                      <p className="mt-2 text-xs text-red-300">{mediaErrorMap[c.id]}</p>
                    )}

                    {c.media && (
                      <div className="mt-3">
                        <MediaPreview media={c.media} compact />
                      </div>
                    )}
                  </div>

                  {isEditing ? (
                    <div className="mt-4 space-y-3 rounded-lg border border-slate-800 bg-[#0b111b] p-4">
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-slate-400">{t('home.hook')}</span>
                        <textarea
                          rows={2}
                          value={editHook}
                          onChange={(e) => setEditHook(e.target.value)}
                          className="w-full rounded-lg border border-slate-700/80 bg-[#111927] px-3 py-2 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-slate-400">
                          {t('aq.script')}
                        </span>
                        <textarea
                          rows={7}
                          value={editScript}
                          onChange={(e) => setEditScript(e.target.value)}
                          className="w-full rounded-lg border border-slate-700/80 bg-[#111927] px-3 py-2 text-xs leading-relaxed text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-slate-400">{t('aq.caption')}</span>
                        <textarea
                          rows={4}
                          value={editCaption}
                          onChange={(e) => setEditCaption(e.target.value)}
                          className="w-full rounded-lg border border-slate-700/80 bg-[#111927] px-3 py-2 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-xs font-medium text-slate-400">{t('aq.hashtags')}</span>
                        <input
                          type="text"
                          value={editHashtags}
                          onChange={(e) => setEditHashtags(e.target.value)}
                          className="w-full rounded-lg border border-slate-700/80 bg-[#111927] px-3 py-2 text-xs text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                      <div className="flex items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => saveEdit(c)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-300"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {t('aq.saveRecheck')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 hover:text-slate-200"
                        >
                          <X className="h-3.5 w-3.5" />
                          {t('biz.cancel')}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 grid gap-4 md:grid-cols-2">
                      <div>
                        <p className="text-xs font-medium text-slate-400">{t('aq.hookHeadline')}</p>
                        <p className="mt-1 text-sm text-slate-200">{c.hook}</p>

                        <p className="mt-4 text-xs font-medium text-slate-400">{t('aq.caption')}</p>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-slate-300">
                          {c.caption}
                        </p>

                        {(c.trackedShortUrl || c.destinationUrl) && (
                          <div className="mt-4 space-y-1.5">
                            <p className="text-xs font-medium text-slate-400">
                              {c.trackedShortUrl ? t('aq.trackedShort') : t('aq.destination')}
                            </p>
                            <p className="break-all font-mono-tabular text-xs text-teal-400">
                              {c.trackedShortUrl || c.destinationUrl}
                            </p>
                            {c.trackedShortUrl ? (
                              <button
                                type="button"
                                onClick={() => {
                                  navigator.clipboard
                                    ?.writeText(c.trackedShortUrl || '')
                                    .then(() => setCardNotice(c.id, t('aq.n.linkCopied')));
                                }}
                                className="inline-flex items-center gap-1 text-xs font-medium text-teal-400 hover:text-teal-300"
                              >
                                <Copy className="h-3 w-3" />
                                {t('aq.copyTracked')}
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleCreateTrackedLink(c)}
                                disabled={creatingLinkId === c.id}
                                className="inline-flex items-center gap-1 text-xs font-medium text-teal-400 hover:text-teal-300 disabled:opacity-50"
                              >
                                <Link2 className="h-3 w-3" />
                                {creatingLinkId === c.id
                                  ? t('aq.creatingLink')
                                  : t('aq.createLink')}
                              </button>
                            )}
                          </div>
                        )}

                        <p className="mt-4 text-xs font-medium text-slate-400">{t('aq.hashtagIdeas')}</p>
                        <p className="mt-1 text-xs text-slate-400">{c.hashtags}</p>
                      </div>

                      <div>
                        <p className="text-xs font-medium text-slate-400">
                          {t('aq.script')}
                        </p>
                        <pre className="mt-1 whitespace-pre-wrap rounded-lg bg-[#0b111b] p-3.5 font-sans text-xs leading-relaxed text-slate-200">
                          {c.script}
                        </pre>
                      </div>
                    </div>
                  )}

                  {(c.factsUsed?.length || c.agentNotes?.length) && (
                    <div className="mt-4 grid gap-4 border-t border-slate-800/70 pt-3 text-xs md:grid-cols-2">
                      {c.factsUsed && c.factsUsed.length > 0 && (
                        <div>
                          <p className="font-medium text-slate-400">{t('aq.factsReferenced')}</p>
                          <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-300">
                            {c.factsUsed.map((fact, idx) => (
                              <li key={idx}>{fact}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {c.agentNotes && c.agentNotes.length > 0 && (
                        <div>
                          <p className="font-medium text-slate-400">{t('aq.reviewNotes')}</p>
                          <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-300">
                            {c.agentNotes.map((note, idx) => (
                              <li key={idx}>{note}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    {c.status === 'Pending review' && !isEditing && (
                      <button
                        type="button"
                        onClick={() => onApproveCampaign(c.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-teal-300 whitespace-nowrap shrink-0"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {t('biz.markApproved')}
                      </button>
                    )}

                    {!isEditing && (
                      <button
                        type="button"
                        onClick={() => startEditing(c)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        {t('aq.edit')}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => handleCopy(c)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {copiedId === c.id ? t('plan.copied') : t('aq.copy')}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (speakingId === c.id) {
                          stopAllVoicePlayback();
                          setSpeakingId(null);
                        } else {
                          setSpeakingId(c.id);
                          const started = speakWithDeviceVoice(
                            `${c.hook}. ${c.script}`,
                            () => setSpeakingId(null),
                            () => setSpeakingId(null)
                          );
                          if (!started) setSpeakingId(null);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
                    >
                      {speakingId === c.id ? (
                        <>
                          <Square className="h-3.5 w-3.5 text-teal-400" />
                          {t('aq.stopAudio')}
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5 text-teal-400" />
                          {t('aq.readAloud')}
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteCampaign(c.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 hover:text-red-400 whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t('aq.delete')}
                    </button>
                  </div>

                  {c.status === 'Approved for manual publishing' && (
                    <div className="mt-4 space-y-3 rounded-lg border border-emerald-900/50 bg-[#0b111b] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-emerald-400">
                            {t('aq.sharePack')}
                          </p>
                          <p className="mt-0.5 text-[11px] text-slate-400">
                            {t('aq.shareHint')}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="button"
                          onClick={() => handleNativeShare(c)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-teal-300 whitespace-nowrap shrink-0"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                          {t('aq.shareApp')}
                        </button>

                        {c.media && (
                          <button
                            type="button"
                            onClick={() => handleDownloadMedia(c)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111927] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
                          >
                            <Download className="h-3.5 w-3.5 text-teal-400" />
                            {t('aq.downloadMedia')}
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            exportMacroPublishPack(c);
                            setCardNotice(c.id, t('aq.n.exported'));
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#111927] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600 whitespace-nowrap shrink-0"
                        >
                          <FileJson className="h-3.5 w-3.5 text-teal-400" />
                          {t('aq.exportPack')}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 border-t border-slate-800/80 pt-2.5 text-xs">
                        <span className="text-[11px] text-slate-500">
                          {t('aq.oneTap')}
                        </span>
                        {PLATFORM_UPLOAD_TARGETS.map((target) => (
                          <a
                            key={target.id}
                            href={target.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => handleAssistedPostClick(c, target.label)}
                            className="inline-flex items-center gap-1 font-medium text-teal-400 hover:text-teal-300"
                          >
                            {t('aq.open', { name: target.label.replace('Open ', '') })}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        ))}
                      </div>

                      {shareNotice[c.id] && (
                        <p className="text-xs text-teal-300">{shareNotice[c.id]}</p>
                      )}
                    </div>
                  )}
                  {c.status !== 'Approved for manual publishing' && shareNotice[c.id] && (
                    <p className="mt-3 text-xs text-teal-300">{shareNotice[c.id]}</p>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
