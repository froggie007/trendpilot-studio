import { useEffect } from 'react';
import type { CampaignDraft } from '../types/trendpilot';
import {
  dueCount,
  getNotifiedOn,
  groupSchedule,
  loadPostedIds,
  loadReminderTime,
  localIso,
  setNotifiedOn,
} from './schedule';

export async function showLocalNotification(title: string, body: string): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registration = await navigator.serviceWorker.getRegistration();
      if (registration) {
        await registration.showNotification(title, { body, icon: '/pwa-192x192.png' });
        return;
      }
    }
    new Notification(title, { body, icon: '/pwa-192x192.png' });
  } catch {
    return;
  }
}

export function useDueReminders(
  campaigns: CampaignDraft[],
  title: string,
  buildBody: (count: number) => string
): void {
  useEffect(() => {
    const check = () => {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
      const now = new Date();
      const today = localIso(now);
      if (getNotifiedOn() === today) return;
      const [hh, mm] = loadReminderTime().split(':').map(Number);
      if (now.getHours() * 60 + now.getMinutes() < hh * 60 + mm) return;
      const count = dueCount(groupSchedule(campaigns, loadPostedIds(), today));
      if (count === 0) return;
      setNotifiedOn(today);
      void showLocalNotification(title, buildBody(count));
    };
    check();
    const timer = setInterval(check, 60_000);
    return () => clearInterval(timer);
  }, [campaigns, title, buildBody]);
}
