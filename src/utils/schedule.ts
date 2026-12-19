import type { CampaignDraft } from '../types/trendpilot';

const POSTED_KEY = 'trendpilot_posted_v1';
const REMIND_TIME_KEY = 'trendpilot_remind_time_v1';
const NOTIFIED_KEY = 'trendpilot_notified_on_v1';
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const OVERDUE_WINDOW_DAYS = 30;
const UPCOMING_DAYS = 7;

export function localIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export interface ScheduleGroups {
  overdue: CampaignDraft[];
  today: CampaignDraft[];
  next: CampaignDraft[];
  needsApproval: CampaignDraft[];
}

function bySchedule(a: CampaignDraft, b: CampaignDraft): number {
  return (a.scheduledFor || '').localeCompare(b.scheduledFor || '') || a.id - b.id;
}

export function groupSchedule(
  campaigns: CampaignDraft[],
  postedIds: Set<number>,
  todayIso: string
): ScheduleGroups {
  const oldest = addDaysIso(todayIso, -OVERDUE_WINDOW_DAYS);
  const last = addDaysIso(todayIso, UPCOMING_DAYS);
  const groups: ScheduleGroups = { overdue: [], today: [], next: [], needsApproval: [] };

  for (const c of campaigns) {
    const iso = c.scheduledFor;
    if (!iso || !ISO_DATE.test(iso) || postedIds.has(c.id)) continue;
    if (iso < oldest || iso > last) continue;

    if (c.status !== 'Approved for manual publishing') {
      groups.needsApproval.push(c);
    } else if (iso < todayIso) {
      groups.overdue.push(c);
    } else if (iso === todayIso) {
      groups.today.push(c);
    } else {
      groups.next.push(c);
    }
  }

  for (const list of Object.values(groups)) list.sort(bySchedule);
  return groups;
}

export function dueCount(groups: ScheduleGroups): number {
  return groups.overdue.length + groups.today.length;
}

export function buildPostText(c: CampaignDraft): string {
  return [c.caption || c.hook, c.hashtags, c.trackedShortUrl || c.destinationUrl]
    .map((part) => (part || '').trim())
    .filter(Boolean)
    .join('\n\n');
}

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  let out = '';
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = encoder.encode(ch).length;
    if (bytes + size > 75) {
      out += `${current}\r\n`;
      current = ' ';
      bytes = 1;
    }
    current += ch;
    bytes += size;
  }
  return out + current;
}

export function normalizeTime(raw: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(raw || '').trim());
  if (!match) return '09:00';
  const h = Math.min(23, Number(match[1]));
  const m = Math.min(59, Number(match[2]));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function buildIcs(
  campaigns: CampaignDraft[],
  options: { now: Date; time: string; calendarName: string; postedIds?: Set<number> }
): string {
  const todayIso = localIso(options.now);
  const time = normalizeTime(options.time);
  const [hh, mm] = time.split(':').map(Number);
  const endMinutes = Math.min(hh * 60 + mm + 30, 23 * 60 + 59);
  const endTime = `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}${String(endMinutes % 60).padStart(2, '0')}00`;
  const stamp = options.now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//TrendPilot//Post schedule//EN',
    'CALSCALE:GREGORIAN',
    `X-WR-CALNAME:${escapeIcsText(options.calendarName)}`,
  ];

  const eligible = campaigns
    .filter(
      (c) =>
        c.status === 'Approved for manual publishing' &&
        c.scheduledFor &&
        ISO_DATE.test(c.scheduledFor) &&
        c.scheduledFor >= todayIso &&
        !options.postedIds?.has(c.id)
    )
    .sort(bySchedule);

  for (const c of eligible) {
    const day = (c.scheduledFor as string).replace(/-/g, '');
    const title = [c.platform, c.product || c.hook].filter(Boolean).join(': ') || 'Post';
    lines.push(
      'BEGIN:VEVENT',
      `UID:trendpilot-post-${c.id}@trendpilot`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${day}T${hh.toString().padStart(2, '0')}${mm.toString().padStart(2, '0')}00`,
      `DTEND:${day}T${endTime}`,
      `SUMMARY:${escapeIcsText(`Publish ${title}`)}`,
      `DESCRIPTION:${escapeIcsText(buildPostText(c))}`,
      'BEGIN:VALARM',
      'ACTION:DISPLAY',
      `DESCRIPTION:${escapeIcsText(`Publish ${title}`)}`,
      'TRIGGER:PT0S',
      'END:VALARM',
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');
  return `${lines.map(foldIcsLine).join('\r\n')}\r\n`;
}

export function loadPostedIds(): Set<number> {
  try {
    const raw = JSON.parse(localStorage.getItem(POSTED_KEY) || '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.map(Number).filter(Number.isFinite) : []);
  } catch {
    return new Set();
  }
}

export function savePostedIds(ids: Set<number>): void {
  try {
    localStorage.setItem(POSTED_KEY, JSON.stringify([...ids].slice(-500)));
  } catch {
    return;
  }
}

export function loadReminderTime(): string {
  try {
    return normalizeTime(localStorage.getItem(REMIND_TIME_KEY) || '09:00');
  } catch {
    return '09:00';
  }
}

export function saveReminderTime(time: string): void {
  try {
    localStorage.setItem(REMIND_TIME_KEY, normalizeTime(time));
  } catch {
    return;
  }
}

export function getNotifiedOn(): string {
  try {
    return localStorage.getItem(NOTIFIED_KEY) || '';
  } catch {
    return '';
  }
}

export function setNotifiedOn(iso: string): void {
  try {
    localStorage.setItem(NOTIFIED_KEY, iso);
  } catch {
    return;
  }
}

const OPEN_TAB_KEY = 'trendpilot_open_calendar_tab';

export function requestCalendarTab(): void {
  try {
    sessionStorage.setItem(OPEN_TAB_KEY, '1');
  } catch {
    return;
  }
}

export function peekCalendarTab(): boolean {
  try {
    return sessionStorage.getItem(OPEN_TAB_KEY) === '1';
  } catch {
    return false;
  }
}

export function clearCalendarTab(): void {
  try {
    sessionStorage.removeItem(OPEN_TAB_KEY);
  } catch {
    return;
  }
}
