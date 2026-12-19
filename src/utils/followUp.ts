import { translate } from '../i18n/translate.ts'; import type { Lang, TKey } from '../i18n/strings.ts';
export type FollowUpTemplateId = 'thanks' | 'details' | 'checkin';

export const FOLLOW_UP_TEMPLATES: FollowUpTemplateId[] = ['thanks', 'details', 'checkin'];

export interface FollowUpContext {
  name: string;
  business: string;
  interest?: string;
}

function firstName(full: string): string {
  return String(full || '').trim().split(/\s+/)[0] || '';
}

function fill(text: string, ctx: FollowUpContext): string {
  const vars: Record<string, string> = {
    name: firstName(ctx.name),
    business: ctx.business.trim(),
    interest: (ctx.interest || '').trim(),
  };
  return text.replace(/\{(name|business|interest)\}/g, (_, key: string) => vars[key]);
}

export function buildFollowUp(
  lang: Lang,
  templateId: FollowUpTemplateId,
  ctx: FollowUpContext
): { subject: string; body: string } {
  const subject = translate(lang, `followup.${templateId}.subject` as TKey);
  const body = translate(lang, `followup.${templateId}.body` as TKey);
  const cleaned = fill(body, ctx)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\s+([,.!?])/g, '$1')
    .replace(/ {2,}/g, ' ');
  return { subject: fill(subject, ctx).replace(/\s{2,}/g, ' ').trim(), body: cleaned };
}
