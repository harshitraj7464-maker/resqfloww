import { AppNotification, Role } from "../types/sos";
import { getSupabaseConfig } from "../lib/supabase";

const NOTIF_KEY = "rf_notifications_v2";

function readNotifs(): AppNotification[] {
  try {
    const raw = localStorage.getItem(NOTIF_KEY);
    return raw ? (JSON.parse(raw) as AppNotification[]) : [];
  } catch {
    return [];
  }
}

function writeNotifs(list: AppNotification[]): void {
  try {
    localStorage.setItem(NOTIF_KEY, JSON.stringify(list.slice(0, 100)));
  } catch {
    // ignore storage quota errors
  }
}

export function getLocalNotifications(userId: string, role: Role): AppNotification[] {
  return readNotifs().filter(
    (n) =>
      n.recipient_id === userId ||
      n.recipient_role === "all" ||
      (role === "admin" && n.recipient_role === "admin")
  );
}

export function addLocalNotification(
  input: Omit<AppNotification, "id" | "read" | "created_at">
): AppNotification {
  const item: AppNotification = {
    ...input,
    id: "ntf-" + Math.random().toString(36).slice(2, 10),
    read: false,
    created_at: new Date().toISOString(),
  };
  const next = [item, ...readNotifs()];
  writeNotifs(next);
  return item;
}

export function markLocalNotificationRead(id: string): void {
  const next = readNotifs().map((n) => (n.id === id ? { ...n, read: true } : n));
  writeNotifs(next);
}

export function markAllLocalNotificationsRead(userId: string, role: Role): void {
  const next = readNotifs().map((n) =>
    n.recipient_id === userId ||
    n.recipient_role === "all" ||
    (role === "admin" && n.recipient_role === "admin")
      ? { ...n, read: true }
      : n
  );
  writeNotifs(next);
}

export function triggerHaptic(pattern: number | number[] = 60): void {
  try {
    if (typeof navigator !== "undefined" && "vibrate" in navigator) {
      navigator.vibrate(pattern);
    }
  } catch {
    // ignore unsupported platforms
  }
}

export function playAlertTone(urgent = false): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = urgent ? "triangle" : "sine";
    osc.frequency.setValueAtTime(urgent ? 880 : 660, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (urgent ? 0.35 : 0.2));
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (urgent ? 0.36 : 0.21));
  } catch {
    // autoplay policy may block without prior gesture
  }
}

export async function triggerBrowserNotification(title: string, body: string): Promise<boolean> {
  if (typeof window === "undefined" || !("Notification" in window)) return false;
  try {
    if (Notification.permission === "granted") {
      new Notification(title, { body, tag: "resqflow-alert" });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermission | "unsupported"> {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  try {
    return await Notification.requestPermission();
  } catch {
    return "denied";
  }
}

export async function getPushReadiness(): Promise<{
  serviceWorkerSupported: boolean;
  serviceWorkerRegistered: boolean;
  vapidConfigured: boolean;
  permission: NotificationPermission | "unsupported";
}> {
  const permission =
    typeof window !== "undefined" && "Notification" in window
      ? Notification.permission
      : "unsupported";
  const swSupported = typeof navigator !== "undefined" && "serviceWorker" in navigator;
  let swRegistered = false;
  if (swSupported) {
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      swRegistered = Boolean(reg);
      if (!reg) {
        await navigator.serviceWorker.register("/sw.js");
        swRegistered = true;
      }
    } catch {
      swRegistered = false;
    }
  }
  const { vapidPublicKey } = getSupabaseConfig();
  return {
    serviceWorkerSupported: swSupported,
    serviceWorkerRegistered: swRegistered,
    vapidConfigured: Boolean(vapidPublicKey),
    permission,
  };
}
