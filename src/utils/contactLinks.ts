export type LinkKind = 'link' | 'whatsapp' | 'call' | 'payment';

export function normalizePhone(raw: string): { digits: string; plus: boolean } | null {
  const text = String(raw || '').trim();
  const digits = text.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return { digits, plus: text.startsWith('+') || text.startsWith('00') };
}

export function buildWhatsAppUrl(rawPhone: string, message?: string): string | null {
  const phone = normalizePhone(rawPhone);
  if (!phone) return null;
  const digits = phone.digits.replace(/^00/, '');
  const text = String(message || '').trim().slice(0, 500);
  return text
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
    : `https://wa.me/${digits}`;
}

export function buildCallUrl(rawPhone: string): string | null {
  const phone = normalizePhone(rawPhone);
  if (!phone) return null;
  return `tel:${phone.plus ? '+' : ''}${phone.digits.replace(/^00/, '')}`;
}

export function isCallUrl(url: string): boolean {
  return /^tel:\+?[0-9]{7,15}$/.test(url.trim());
}

export function buildMailtoUrl(email: string, subject: string, body: string): string {
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export interface ResolvedContactLink {
  kind: 'whatsapp' | 'call';
  url: string;
  phone: string;
  message?: string;
}

export function resolveContactLink(
  kind: string,
  rawPhone: string,
  cleanMessage: string
): ResolvedContactLink | null {
  if (kind !== 'whatsapp' && kind !== 'call') return null;
  const parsed = normalizePhone(rawPhone);
  if (!parsed) return null;
  const phone = `${parsed.plus ? '+' : ''}${parsed.digits.replace(/^00/, '')}`;
  if (kind === 'whatsapp') {
    const message = cleanMessage.trim() || undefined;
    const url = buildWhatsAppUrl(phone, message);
    return url ? { kind, url, phone, message } : null;
  }
  const url = buildCallUrl(phone);
  return url ? { kind, url, phone } : null;
}
