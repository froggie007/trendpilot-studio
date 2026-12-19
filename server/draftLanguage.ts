const LANGUAGES: Record<string, { name: string }> = {
  en: { name: 'English' },
  es: { name: 'Spanish' },
  fr: { name: 'Canadian French' },
};

export interface DraftLanguage {
  code: string;
  rule: string;
}

export function resolveDraftLanguage(raw: unknown): DraftLanguage | null {
  const code = String(raw || '').trim().toLowerCase();
  const language = LANGUAGES[code];
  if (!language) return null;
  return {
    code,
    rule: `7. LANGUAGE: Write conceptSummary, hook, script, caption, hashtags and selfCheckNotes in ${language.name}. Keep product names, links and any required disclaimer exactly as provided.`,
  };
}
