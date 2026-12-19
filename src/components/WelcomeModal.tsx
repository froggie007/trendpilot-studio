import { useState } from 'react';
import { LANGUAGES, setLang, useLang, useT, type Lang } from '../i18n';
import { sanitizeExternalUrl } from '../utils/claimCheck';
import type { BusinessProfile } from '../types/trendpilot';

interface WelcomeModalProps {
  current: BusinessProfile;
  onSave: (profile: BusinessProfile) => void;
  onClose: () => void;
}

export function WelcomeModal({ current, onSave, onClose }: WelcomeModalProps) {
  const t = useT();
  const lang = useLang();
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [market, setMarket] = useState('');
  const [website, setWebsite] = useState('');
  const [error, setError] = useState('');

  const inputClass =
    'mt-1 w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2.5 text-sm text-slate-100 outline-none focus:border-teal-400';

  const submit = () => {
    if (!name.trim()) {
      setError(t('welcome.nameRequired'));
      return;
    }
    const rawSite = website.trim();
    const site = rawSite
      ? sanitizeExternalUrl(/^https?:\/\//i.test(rawSite) ? rawSite : `https://${rawSite}`) || ''
      : '';
    onSave({
      ...current,
      name: name.trim(),
      category: category.trim(),
      market: market.trim(),
      url: site,
      updatedAt: new Date().toISOString(),
    });
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center overflow-y-auto bg-black/70 p-4 sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="welcome-title"
        className="w-full max-w-lg rounded-xl border border-slate-800 bg-[#111927] p-6 text-slate-200"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id="welcome-title" className="text-xl font-bold text-slate-50">
            {t('welcome.title')}
          </h2>
          <label className="flex items-center gap-2 text-xs text-slate-400">
            <span className="sr-only sm:not-sr-only">{t('lang.label')}</span>
            <select
              value={lang}
              onChange={(e) => setLang(e.target.value as Lang)}
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
            >
              {LANGUAGES.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-slate-300">{t('welcome.subtitle')}</p>

        <div className="mt-5 space-y-4">
          <label className="block text-sm font-medium text-slate-200">
            {t('welcome.name')}
            <input
              className={inputClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('welcome.namePh')}
              autoFocus
              autoComplete="organization"
            />
          </label>
          <label className="block text-sm font-medium text-slate-200">
            {t('welcome.category')}
            <input
              className={inputClass}
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder={t('welcome.categoryPh')}
            />
          </label>
          <label className="block text-sm font-medium text-slate-200">
            {t('welcome.market')}
            <input
              className={inputClass}
              value={market}
              onChange={(e) => setMarket(e.target.value)}
              placeholder={t('welcome.marketPh')}
            />
          </label>
          <label className="block text-sm font-medium text-slate-200">
            {t('welcome.website')}
            <input
              className={inputClass}
              value={website}
              onChange={(e) => setWebsite(e.target.value)}
              placeholder={t('welcome.websitePh')}
              inputMode="url"
              autoComplete="url"
            />
          </label>
        </div>

        {error && (
          <p role="alert" className="mt-3 text-sm text-red-300">
            {error}
          </p>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-slate-500">{t('welcome.privacy')}</p>
          <div className="flex items-center gap-3">
            <button type="button" onClick={onClose} className="text-sm text-slate-400 hover:text-slate-200">
              {t('welcome.skip')}
            </button>
            <button
              type="button"
              onClick={submit}
              className="rounded-lg bg-teal-400 px-5 py-2.5 text-sm font-semibold text-slate-950 hover:bg-teal-300"
            >
              {t('welcome.start')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
