import { useMemo, useState } from 'react';
import { Copy, Mail, MessageCircle } from 'lucide-react';
import { LANGUAGES, useLang, useT, type Lang, type TKey } from '../i18n';
import { buildMailtoUrl, buildWhatsAppUrl, normalizePhone } from '../utils/contactLinks';
import { FOLLOW_UP_TEMPLATES, buildFollowUp, type FollowUpTemplateId } from '../utils/followUp';

interface FollowUpPanelProps {
  name: string;
  email: string;
  phone?: string;
  interest?: string;
  business: string;
  onContacted: () => void;
}

export function FollowUpPanel({ name, email, phone, interest, business, onContacted }: FollowUpPanelProps) {
  const t = useT();
  const ownerLang = useLang();
  const [lang, setLang] = useState<Lang>(ownerLang);
  const [templateId, setTemplateId] = useState<FollowUpTemplateId>('thanks');
  const [copied, setCopied] = useState(false);

  const message = useMemo(
    () => buildFollowUp(lang, templateId, { name, business: business || '', interest }),
    [lang, templateId, name, business, interest]
  );

  const canWhatsApp = Boolean(phone && normalizePhone(phone));

  const sendEmail = () => {
    window.location.href = buildMailtoUrl(email, message.subject, message.body);
    onContacted();
  };

  const sendWhatsApp = () => {
    const href = buildWhatsAppUrl(phone || '', message.body);
    if (!href) return;
    window.open(href, '_blank', 'noopener,noreferrer');
    onContacted();
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${message.subject}\n\n${message.body}`);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const selectClass =
    'rounded-lg border border-slate-700 bg-[#0b111b] px-2.5 py-1.5 text-xs text-slate-100 focus:border-teal-400 focus:outline-none';

  return (
    <div className="space-y-3 rounded-lg border border-slate-800 bg-[#0b111b] p-4">
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={templateId}
          onChange={(e) => setTemplateId(e.target.value as FollowUpTemplateId)}
          aria-label={t('followup.title')}
          className={selectClass}
        >
          {FOLLOW_UP_TEMPLATES.map((id) => (
            <option key={id} value={id}>
              {t(`followup.${id}.label` as TKey)}
            </option>
          ))}
        </select>
        <select
          value={lang}
          onChange={(e) => setLang(e.target.value as Lang)}
          aria-label={t('lang.label')}
          className={selectClass}
        >
          {LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
      </div>

      <div>
        <p className="text-xs font-medium text-slate-200">{message.subject}</p>
        <pre className="mt-1 whitespace-pre-wrap font-sans text-xs leading-relaxed text-slate-400">
          {message.body}
        </pre>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={sendEmail}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-400 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-teal-300"
        >
          <Mail className="h-3.5 w-3.5" />
          {t('followup.email')}
        </button>
        {canWhatsApp && (
          <button
            type="button"
            onClick={sendWhatsApp}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-500/40 px-3 py-1.5 text-xs font-medium text-teal-300 hover:border-teal-400"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            {t('followup.whatsapp')}
          </button>
        )}
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-600"
        >
          <Copy className="h-3.5 w-3.5" />
          {copied ? t('followup.copied') : t('followup.copy')}
        </button>
      </div>
    </div>
  );
}
