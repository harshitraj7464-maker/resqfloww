import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, PhoneCall, Radio, ShieldAlert } from "lucide-react";
import { AppNotification, EmergencySeverity, EmergencyStatus, Role } from "../types/sos";
import { isSupabaseConfigured } from "../lib/supabase";
import {
  getLocalNotifications,
  markAllLocalNotificationsRead,
  markLocalNotificationRead,
} from "../services/notifications";
import { subscribeLocalSync } from "../services/dispatchEngine";
import { statusLabel } from "../services/stateMachine";

export const Logo = () => (
  <Link to="/" className="flex items-center gap-2 font-bold tracking-wide text-white">
    <span className="grid h-8 w-8 place-items-center rounded bg-blue-600 text-white">R</span>
    <span>RESQFLOW</span>
  </Link>
);

export const SEVERITY_BADGE: Record<EmergencySeverity, string> = {
  CRITICAL: "text-red-200 border-red-500/60 bg-red-600/25",
  HIGH: "text-orange-200 border-orange-500/50 bg-orange-500/20",
  MEDIUM: "text-amber-200 border-amber-500/50 bg-amber-500/15",
  LOW: "text-blue-200 border-blue-500/50 bg-blue-500/15",
};

export const STATUS_BADGE: Record<EmergencyStatus, string> = {
  SOS_CREATED: "text-red-200 border-red-500/50 bg-red-500/20",
  SEARCHING_FOR_VOLUNTEER: "text-amber-200 border-amber-500/50 bg-amber-500/20",
  VOLUNTEER_ALERTED: "text-amber-100 border-amber-400/60 bg-amber-500/25",
  ASSIGNED: "text-blue-200 border-blue-500/50 bg-blue-500/20",
  VOLUNTEER_EN_ROUTE: "text-cyan-200 border-cyan-500/50 bg-cyan-500/20",
  VOLUNTEER_ARRIVED: "text-emerald-200 border-emerald-500/50 bg-emerald-500/20",
  HELP_IN_PROGRESS: "text-emerald-200 border-emerald-400/60 bg-emerald-600/25",
  RESOLVED: "text-emerald-300 border-emerald-500/40 bg-emerald-500/15",
  CANCELLED: "text-slate-300 border-slate-500/40 bg-slate-600/20",
  UNABLE_TO_ASSIGN: "text-red-200 border-red-500/60 bg-red-600/25",
};

export function StatusPill({ status }: { status: EmergencyStatus }) {
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold ${STATUS_BADGE[status]}`}>
      {statusLabel(status)}
    </span>
  );
}

export function SeverityPill({ severity }: { severity: EmergencySeverity }) {
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold tracking-wider ${SEVERITY_BADGE[severity]}`}>
      {severity}
    </span>
  );
}

export function ModeBanner() {
  const prod = isSupabaseConfigured();
  if (prod) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
        <Radio className="h-3 w-3 animate-pulse" />
        LIVE BACKEND
      </span>
    );
  }
  return (
    <span
      title="Supabase credentials are not configured. Running in single-browser local development fallback mode."
      className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-300"
    >
      <ShieldAlert className="h-3 w-3" />
      LOCAL DEV MODE (Single-Browser)
    </span>
  );
}

export function Call112Button({ compact = false }: { compact?: boolean }) {
  return (
    <a
      href="tel:112"
      className={
        compact
          ? "inline-flex items-center gap-1.5 rounded-lg border border-red-500/60 bg-red-600/20 px-3 py-1.5 text-xs font-bold text-red-200 transition hover:bg-red-600/35"
          : "inline-flex w-full items-center justify-center gap-2 rounded-xl border border-red-500/70 bg-red-950/60 px-4 py-3 text-sm font-bold text-red-100 transition hover:bg-red-900/70 focus:outline-none focus:ring-2 focus:ring-red-400"
      }
      aria-label="Call India National Emergency Services 112"
    >
      <PhoneCall className="h-4 w-4 text-red-400" />
      {compact ? "Call 112" : "Call Emergency Services (112)"}
    </a>
  );
}

export function NotificationBell({ userId, role }: { userId: string; role: Role }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);

  useEffect(() => {
    const refresh = () => setItems(getLocalNotifications(userId, role));
    refresh();
    const unsub = subscribeLocalSync(refresh);
    const id = setInterval(refresh, 3000);
    return () => {
      unsub();
      clearInterval(id);
    };
  }, [userId, role]);

  const unread = items.filter((n) => !n.read).length;

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="btn2 relative !px-2.5 !py-2"
        aria-label={`Notifications (${unread} unread)`}
      >
        <Bell className="h-4 w-4" />
        {unread > 0 && (
          <span className="absolute -right-1 -top-1 grid h-4 min-w-[16px] place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white">
            {unread}
          </span>
        )}
      </button>

      {open && (
        <div className="card absolute right-0 z-50 mt-2 w-80 max-w-[90vw] p-3 text-xs shadow-2xl">
          <div className="mb-2 flex items-center justify-between border-b border-[#1f2c44] pb-2">
            <span className="font-semibold text-white">Notifications</span>
            {items.length > 0 && (
              <button
                type="button"
                className="text-blue-400 hover:underline"
                onClick={() => {
                  markAllLocalNotificationsRead(userId, role);
                  setItems(getLocalNotifications(userId, role));
                }}
              >
                Mark all read
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="py-4 text-center text-slate-400">No notifications yet.</p>
          ) : (
            <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {items.slice(0, 12).map((n) => (
                <li
                  key={n.id}
                  onClick={() => {
                    markLocalNotificationRead(n.id);
                    setItems(getLocalNotifications(userId, role));
                  }}
                  className={`cursor-pointer rounded-lg border p-2.5 transition ${
                    n.read
                      ? "border-[#1b273d] bg-[#0c1423]/60 text-slate-400"
                      : "border-blue-500/40 bg-blue-500/10 text-slate-100"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{n.title}</span>
                    <span className="text-[10px] text-slate-500">
                      {new Date(n.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] leading-relaxed">{n.body}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
