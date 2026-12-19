import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowUpRight, CheckCircle2, CreditCard, Loader2, MessageCircle, Phone, Send } from 'lucide-react';
import { translateDefault, useLang, useT } from '../i18n';
import { isCallUrl } from '../utils/contactLinks';
import { fetchPublicLeadPage, submitPublicLead } from '../services/publicLeadClient';
import type { LeadPageRecord } from '../types/trendpilot';
import { sanitizeExternalUrl } from '../utils/claimCheck';

interface PublicLeadPageProps {
  slug: string;
}

function resolveSafeButtonHref(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (/^\/r\/[a-z0-9_-]{3,48}$/i.test(trimmed) || isCallUrl(trimmed)) {
    return trimmed;
  }
  return sanitizeExternalUrl(trimmed);
}

export function PublicLeadPage({ slug }: PublicLeadPageProps) {
  const t = useT();
  const lang = useLang();
  const tx = (text: string) => translateDefault(lang, text);
  const [page, setPage] = useState<LeadPageRecord | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [interest, setInterest] = useState('');
  const [message, setMessage] = useState('');
  const [consentGiven, setConsentGiven] = useState(false);
  const [honeypot, setHoneypot] = useState('');

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const searchParams =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams();
  const previewToken = searchParams.get('preview') || '';
  const isPreview = Boolean(previewToken);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setLoadError('');
    fetchPublicLeadPage(slug, previewToken)
      .then((loaded) => {
        if (!active) return;
        setPage(loaded);
        if (loaded.form.collectInterest && loaded.form.interestOptions.length > 0) {
          setInterest(loaded.form.interestOptions[0]);
        }
        if (typeof document !== 'undefined') {
          document.title = `${loaded.title} · ${loaded.brandName}`;
        }
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(
          err instanceof Error ? err.message : 'This page could not be found.'
        );
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [slug, previewToken]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!page || isSubmitting) return;

    if (!name.trim()) {
      setSubmitError(t('pub.errName'));
      return;
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) {
      setSubmitError(t('pub.errEmail'));
      return;
    }
    if (!consentGiven) {
      setSubmitError(t('pub.errConsent'));
      return;
    }

    setSubmitError('');
    setIsSubmitting(true);
    try {
      await submitPublicLead(page.slug, {
        name: name.trim(),
        email: email.trim(),
        phone: page.form.collectPhone ? phone.trim() : undefined,
        interest: page.form.collectInterest ? interest.trim() : undefined,
        message: page.form.collectMessage ? message.trim() : undefined,
        consentGiven,
        utmSource: searchParams.get('utm_source') || undefined,
        utmMedium: searchParams.get('utm_medium') || undefined,
        utmCampaign: searchParams.get('utm_campaign') || undefined,
        _hp: honeypot,
      });
      setSubmitted(true);
      setName('');
      setEmail('');
      setPhone('');
      setMessage('');
      setConsentGiven(false);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : t('pub.errSend')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0b111b] px-4 py-10 text-slate-100">
      <main className="mx-auto max-w-lg space-y-6">
        {isLoading ? (
          <div className="space-y-4 rounded-xl border border-slate-800 bg-[#111927] p-6">
            <div className="h-4 w-28 animate-pulse rounded bg-slate-800" />
            <div className="h-7 w-3/4 animate-pulse rounded bg-slate-800" />
            <div className="h-16 w-full animate-pulse rounded bg-slate-900" />
            <div className="h-12 w-full animate-pulse rounded bg-slate-900" />
          </div>
        ) : loadError || !page ? (
          <section className="rounded-xl border border-slate-800 bg-[#111927] p-8 text-center">
            <h1 className="text-xl font-bold text-slate-100">{t('pub.unavailable')}</h1>
            <p className="mt-2 text-sm text-slate-400">
              {loadError || t('pub.unavailableBody')}
            </p>
          </section>
        ) : (
          <>
            {isPreview && !page.published && (
              <div className="rounded-lg border border-amber-700/60 bg-amber-950/30 px-4 py-2.5 text-xs text-amber-200">
                {t('pub.draftBanner')}
              </div>
            )}

            <header className="rounded-xl border border-slate-800 bg-[#111927] p-6">
              <p className="text-xs font-medium text-teal-400">
                {page.brandName}
                {page.market ? ` · ${page.market}` : ''}
              </p>
              <h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-50">
                {page.title}
              </h1>
              {page.subtitle && (
                <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
                  {tx(page.subtitle)}
                </p>
              )}

              {page.featuredProductName && (
                <div className="mt-5 border-t border-slate-800 pt-4">
                  <p className="text-xs font-medium text-slate-400">{t('pub.featured')}</p>
                  <p className="mt-1 text-sm font-semibold text-slate-100">
                    {page.featuredProductName}
                  </p>
                  {page.featuredProductFacts && (
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                      {page.featuredProductFacts}
                    </p>
                  )}
                </div>
              )}
            </header>

            {page.links.length > 0 && (
              <section className="space-y-3" aria-label={t('pub.linksLabel')}>
                {page.links.map((item) => {
                  const safeHref = resolveSafeButtonHref(item.url);
                  if (!safeHref) return null;
                  return (
                    <a
                      key={item.id}
                      href={safeHref}
                      target={item.kind === 'call' ? undefined : '_blank'}
                      rel="noopener noreferrer"
                      className="flex items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#111927] px-5 py-4 transition-colors hover:border-teal-400/70"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-100">{tx(item.label)}</p>
                        {item.description && (
                          <p className="mt-0.5 text-xs text-slate-400">{tx(item.description)}</p>
                        )}
                      </div>
                      {item.kind === 'whatsapp' ? (
                        <MessageCircle className="h-4 w-4 shrink-0 text-teal-400" aria-hidden="true" />
                      ) : item.kind === 'call' ? (
                        <Phone className="h-4 w-4 shrink-0 text-teal-400" aria-hidden="true" />
                      ) : item.kind === 'payment' ? (
                        <CreditCard className="h-4 w-4 shrink-0 text-teal-400" aria-hidden="true" />
                      ) : (
                        <ArrowUpRight className="h-4 w-4 shrink-0 text-teal-400" aria-hidden="true" />
                      )}
                    </a>
                  );
                })}
              </section>
            )}

            {page.form.enabled && (
              <section className="rounded-xl border border-slate-800 bg-[#111927] p-6">
                <h2 className="text-base font-semibold text-slate-100">
                  {tx(page.form.heading)}
                </h2>

                {submitted ? (
                  <div className="mt-4 space-y-4 rounded-lg border border-emerald-800/60 bg-emerald-950/25 p-5">
                    <div className="flex items-start gap-3">
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                      <p className="text-sm leading-relaxed text-slate-100">
                        {tx(page.form.successMessage)}
                      </p>
                    </div>
                    {(() => {
                      const chat = page.links.find((l) => l.kind === 'whatsapp');
                      const href = chat ? resolveSafeButtonHref(chat.url) : null;
                      if (!href) return null;
                      return (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-2 rounded-lg bg-teal-400 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-teal-300"
                        >
                          <MessageCircle className="h-4 w-4" aria-hidden="true" />
                          {t('public.chatNow')}
                        </a>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => setSubmitted(false)}
                      className="text-xs font-medium text-teal-400 hover:text-teal-300"
                    >
                      {t('pub.another')}
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleSubmit} className="mt-4 space-y-4">
                    <div className="sr-only" aria-hidden="true">
                      <label>
                        Leave this empty
                        <input
                          type="text"
                          tabIndex={-1}
                          autoComplete="off"
                          value={honeypot}
                          onChange={(e) => setHoneypot(e.target.value)}
                        />
                      </label>
                    </div>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-slate-300">{t('pub.yourName')}</span>
                      <input
                        type="text"
                        required
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={t('pub.namePh')}
                        className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                      />
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-slate-300">{t('pub.email')}</span>
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                      />
                    </label>

                    {page.form.collectPhone && (
                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-slate-300">
                          {t('pub.phone')}
                        </span>
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+1 (555) 123-4567"
                          className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                    )}

                    {page.form.collectInterest && (
                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-slate-300">
                          {tx(page.form.interestLabel)}
                        </span>
                        {page.form.interestOptions.length > 0 ? (
                          <select
                            value={interest}
                            onChange={(e) => setInterest(e.target.value)}
                            className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                          >
                            {page.form.interestOptions.map((opt) => (
                              <option key={opt} value={opt}>
                                {tx(opt)}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            value={interest}
                            onChange={(e) => setInterest(e.target.value)}
                            className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                          />
                        )}
                      </label>
                    )}

                    {page.form.collectMessage && (
                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-slate-300">{t('pub.message')}</span>
                        <textarea
                          rows={3}
                          value={message}
                          onChange={(e) => setMessage(e.target.value)}
                          placeholder={t('pub.messagePh')}
                          className="w-full rounded-lg border border-slate-700/80 bg-[#0b111b] px-3.5 py-2.5 text-sm text-slate-100 focus:border-teal-400 focus:outline-none"
                        />
                      </label>
                    )}

                    <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-300">
                      <input
                        type="checkbox"
                        checked={consentGiven}
                        onChange={(e) => setConsentGiven(e.target.checked)}
                        className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-[#0b111b] text-teal-400"
                      />
                      <span className="leading-relaxed">{tx(page.form.consentText)}</span>
                    </label>

                    {submitError && (
                      <p className="text-xs font-medium text-red-400">{submitError}</p>
                    )}

                    <button
                      type="submit"
                      disabled={isSubmitting}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-400 px-4 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-teal-300 disabled:opacity-50"
                    >
                      {isSubmitting ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          {t('pub.sending')}
                        </>
                      ) : (
                        <>
                          <Send className="h-4 w-4" />
                          {tx(page.form.submitLabel)}
                        </>
                      )}
                    </button>
                  </form>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </div>
  );
}
