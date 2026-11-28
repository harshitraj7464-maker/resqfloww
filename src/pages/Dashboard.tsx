import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  LayoutGrid,
  Menu,
  PhoneCall,
  Route,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Truck,
  Users,
  Warehouse,
  X,
  Zap,
} from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import {
  ModeBanner,
  NotificationBell,
  SEVERITY_BADGE,
  SeverityPill,
  StatusPill,
} from "../components/ui";
import EmergencyMap, { MapMarker } from "../components/EmergencyMap";
import RouteOptimizerPanel from "../components/RouteOptimizerPanel";
import WarehousePanel from "../components/WarehousePanel";
import VolunteerMovementPanel from "../components/VolunteerMovementPanel";
import SosAudioControl from "../components/SosAudioControl";
import {
  fetchAllEmergencies,
  fetchEventsForEmergency,
  localDispatch,
  localStorageAdapter,
  subscribeEmergencyRealtime,
  transitionSosStatus,
  broadcastSync,
} from "../services/dispatchEngine";
import { ACTIVE_STATUSES } from "../services/stateMachine";
import { getSupabaseClient, getSupabaseConfig, isSupabaseConfigured } from "../lib/supabase";
import { haversineDistanceKm } from "../services/matching";
import {
  aiAssignOne,
  AiDecision,
  AiDispatchConfig,
  clearAiLog,
  getAiConfig,
  getAiLog,
  planAssignment,
  runAiSweep,
  selectAutoTargets,
  setAiConfig,
} from "../services/autoDispatch";
import { getPushReadiness } from "../services/notifications";
import { EmergencyEvent, EmergencyRecord, EmergencySeverity, VolunteerProfile } from "../types/sos";

type NavId = "ov" | "sos" | "ai" | "ops" | "route" | "wh" | "team" | "an" | "set";

const NAV_ITEMS: Array<{ id: NavId; label: string; icon: typeof LayoutGrid }> = [
  { id: "ov", label: "Overview", icon: LayoutGrid },
  { id: "sos", label: "Live SOS Reports", icon: AlertTriangle },
  { id: "ai", label: "AI Dispatch", icon: Sparkles },
  { id: "ops", label: "Relief Operations", icon: Truck },
  { id: "route", label: "Route Optimizer", icon: Route },
  { id: "wh", label: "Warehouses", icon: Warehouse },
  { id: "team", label: "Volunteer Teams", icon: Users },
  { id: "an", label: "Analytics", icon: BarChart3 },
  { id: "set", label: "Settings", icon: Settings },
];

export default function Dashboard() {
  const { session, logout } = useAuth();
  const s = session!;

  const [page, setPage] = useState<NavId>("ov");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState("");
  const [severityFilter, setSeverityFilter] = useState<"ALL" | EmergencySeverity | "UNASSIGNED">("ALL");

  const [emergencies, setEmergencies] = useState<EmergencyRecord[]>([]);
  const [volunteers, setVolunteers] = useState<VolunteerProfile[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedEvents, setSelectedEvents] = useState<EmergencyEvent[]>([]);
  const [assignVolId, setAssignVolId] = useState<string>("");
  const [clock, setClock] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [pushInfo, setPushInfo] = useState<Awaited<ReturnType<typeof getPushReadiness>> | null>(null);
  const [aiCfg, setAiCfgState] = useState<AiDispatchConfig>(() => getAiConfig());
  const [aiLog, setAiLog] = useState<AiDecision[]>(() => getAiLog());
  const [aiRunning, setAiRunning] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setErrorMsg("");
      if (!isSupabaseConfigured()) {
        localDispatch.processExpiredOffers();
        setEmergencies(localStorageAdapter.getEmergencies());
        setVolunteers(localStorageAdapter.getVolunteers());
      } else {
        const sb = getSupabaseClient()!;
        const [emList, volRes] = await Promise.all([
          fetchAllEmergencies(),
          sb.from("volunteers").select("*, profiles:user_id(name, email, phone, avatar_url)"),
        ]);
        setEmergencies(emList);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const mappedVols: VolunteerProfile[] = (volRes.data ?? []).map((v: any) => ({
          user_id: v.user_id,
          name: v.profiles?.name ?? "Volunteer",
          email: v.profiles?.email,
          phone: v.profiles?.phone,
          avatar_url: v.profiles?.avatar_url,
          skills: v.skills ?? [],
          equipment: v.equipment ?? [],
          verified: v.verified,
          active: v.active,
          suspended: v.suspended,
          alerts_opted_in: v.alerts_opted_in,
          available: v.available,
          busy: v.busy,
          latitude: v.latitude,
          longitude: v.longitude,
          accuracy: v.accuracy,
          location_updated_at: v.location_updated_at,
          max_active_incidents: v.max_active_incidents,
          current_active_incidents: v.current_active_incidents,
          reliability_score: v.reliability_score,
        }));
        setVolunteers(mappedVols);
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : "Could not reach operations backend.");
    }
  }, []);

  useEffect(() => {
    void refresh();
    void getPushReadiness().then(setPushInfo);
    const unsub = subscribeEmergencyRealtime(() => {
      void refresh();
    });
    const poll = setInterval(() => void refresh(), 2000);
    const tick = setInterval(
      () =>
        setClock(
          new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "medium" })
        ),
      1000
    );
    return () => {
      unsub();
      clearInterval(poll);
      clearInterval(tick);
    };
  }, [refresh]);

  const updateAiCfg = (patch: Partial<AiDispatchConfig>) => {
    setAiCfgState(setAiConfig(patch));
  };

  // AI auto-dispatch: whenever data changes and the switch is ON, assign every waiting SOS.
  useEffect(() => {
    if (!aiCfg.enabled) return;
    let cancelled = false;
    void runAiSweep({
      emergencies,
      volunteers,
      actor: { id: s.id, name: s.name },
      config: aiCfg,
      trigger: "auto",
    }).then((decisions) => {
      if (cancelled || decisions.length === 0) return;
      setAiLog(getAiLog());
      void refresh();
    });
    return () => {
      cancelled = true;
    };
  }, [aiCfg, emergencies, volunteers, s.id, s.name, refresh]);

  const handleAiRunNow = async () => {
    setAiRunning(true);
    try {
      await runAiSweep({
        emergencies,
        volunteers,
        actor: { id: s.id, name: s.name },
        config: aiCfg,
        trigger: "manual",
      });
      setAiLog(getAiLog());
      await refresh();
    } finally {
      setAiRunning(false);
    }
  };

  const handleAiAssignSelected = async () => {
    if (!selectedEmergency) return;
    setAiRunning(true);
    try {
      await aiAssignOne(selectedEmergency, volunteers, { id: s.id, name: s.name }, aiCfg, "manual");
      setAiLog(getAiLog());
      await refresh();
    } finally {
      setAiRunning(false);
    }
  };

  const selectedEmergency = useMemo(
    () => emergencies.find((e) => e.id === selectedId) ?? null,
    [emergencies, selectedId]
  );

  useEffect(() => {
    if (!selectedId) {
      setSelectedEvents([]);
      return;
    }
    void fetchEventsForEmergency(selectedId).then(setSelectedEvents);
  }, [selectedId, emergencies]);

  const activeEmergencies = useMemo(
    () => emergencies.filter((e) => ACTIVE_STATUSES.has(e.status)),
    [emergencies]
  );

  const unassignedCritical = useMemo(
    () =>
      activeEmergencies.filter(
        (e) =>
          !e.assigned_volunteer_id &&
          (e.severity === "CRITICAL" || e.status === "UNABLE_TO_ASSIGN" || e.escalated)
      ),
    [activeEmergencies]
  );

  const filteredEmergencies = useMemo(() => {
    const q = query.trim().toLowerCase();
    return emergencies.filter((e) => {
      if (severityFilter === "UNASSIGNED" && e.assigned_volunteer_id) return false;
      if (severityFilter !== "ALL" && severityFilter !== "UNASSIGNED" && e.severity !== severityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        e.id +
        " " +
        e.location_text +
        " " +
        e.emergency_type +
        " " +
        e.status +
        " " +
        (e.assigned_volunteer_name || "") +
        " " +
        e.requester_name
      )
        .toLowerCase()
        .includes(q);
    });
  }, [emergencies, query, severityFilter]);

  const mapMarkers: MapMarker[] = useMemo(() => {
    const list: MapMarker[] = [];
    for (const em of activeEmergencies) {
      if (em.latitude != null && em.longitude != null) {
        list.push({
          id: em.id,
          lat: em.latitude,
          lng: em.longitude,
          label: `${em.id} · ${em.emergency_type}${em.assigned_volunteer_id ? "" : " (UNASSIGNED)"}`,
          kind: em.id === selectedId ? "emergency" : "other_emergency",
          severity: em.severity,
          onClick: () => setSelectedId(em.id),
        });
      }
    }
    for (const v of volunteers) {
      if (v.verified && !v.suspended && v.latitude != null && v.longitude != null) {
        list.push({
          id: v.user_id,
          lat: v.latitude,
          lng: v.longitude,
          label: `${v.name} (${v.busy ? "Busy" : v.available ? "Available" : "Offline"})`,
          kind: "volunteer",
        });
      }
    }
    return list;
  }, [activeEmergencies, selectedId, volunteers]);

  const handleVerifyVolunteer = async (vol: VolunteerProfile, verified: boolean) => {
    const sb = getSupabaseClient();
    if (!sb) {
      localStorageAdapter.saveVolunteers(
        localStorageAdapter
          .getVolunteers()
          .map((v) => (v.user_id === vol.user_id ? { ...v, verified } : v))
      );
      broadcastSync("admin_verify_vol");
    } else {
      await sb.from("volunteers").update({ verified }).eq("user_id", vol.user_id);
      await sb
        .from("profiles")
        .update({ verification_status: verified ? "verified" : "pending" })
        .eq("id", vol.user_id);
    }
    await refresh();
  };

  const handleSuspendVolunteer = async (vol: VolunteerProfile, suspended: boolean) => {
    const sb = getSupabaseClient();
    if (!sb) {
      localStorageAdapter.saveVolunteers(
        localStorageAdapter
          .getVolunteers()
          .map((v) =>
            v.user_id === vol.user_id
              ? { ...v, suspended, available: suspended ? false : v.available }
              : v
          )
      );
      broadcastSync("admin_suspend_vol");
    } else {
      await sb
        .from("volunteers")
        .update({ suspended, available: suspended ? false : vol.available })
        .eq("user_id", vol.user_id);
      await sb
        .from("profiles")
        .update({ verification_status: suspended ? "suspended" : vol.verified ? "verified" : "pending" })
        .eq("id", vol.user_id);
    }
    await refresh();
  };

  const handleManualAssign = async () => {
    if (!selectedEmergency || !assignVolId) return;
    const sb = getSupabaseClient();
    if (!sb) {
      localDispatch.adminManualAssign(selectedEmergency.id, assignVolId, s.id, s.name);
    } else {
      const vol = volunteers.find((v) => v.user_id === assignVolId);
      await sb
        .from("emergencies")
        .update({
          status: "ASSIGNED",
          assigned_volunteer_id: assignVolId,
          assigned_volunteer_name: vol?.name ?? "Assigned Volunteer",
          escalated: false,
          updated_at: new Date().toISOString(),
        })
        .eq("id", selectedEmergency.id);
      await sb.from("emergency_events").insert({
        emergency_id: selectedEmergency.id,
        actor_id: s.id,
        actor_role: "admin",
        actor_name: s.name,
        event_type: "ADMIN_ASSIGNED",
        previous_status: selectedEmergency.status,
        new_status: "ASSIGNED",
        message: `Operations admin assigned ${vol?.name ?? assignVolId}.`,
      });
    }
    setAssignVolId("");
    await refresh();
  };

  const handleMarkExternal112 = async (em: EmergencyRecord) => {
    const sb = getSupabaseClient();
    if (!sb) {
      localStorageAdapter.saveEmergencies(
        localStorageAdapter
          .getEmergencies()
          .map((x) =>
            x.id === em.id ? { ...x, requires_external_services: true, escalated: true } : x
          )
      );
      localStorageAdapter.saveEvents([
        ...localStorageAdapter.getEvents(),
        {
          id: "EVT-" + Math.random().toString(36).slice(2, 8),
          emergency_id: em.id,
          actor_id: s.id,
          actor_role: "admin",
          actor_name: s.name,
          event_type: "EXTERNAL_112_ESCALATED",
          previous_status: em.status,
          new_status: em.status,
          message: "Marked as requiring external government emergency services (112).",
          created_at: new Date().toISOString(),
        },
      ]);
      broadcastSync("external_112");
    } else {
      await sb
        .from("emergencies")
        .update({ requires_external_services: true, escalated: true })
        .eq("id", em.id);
    }
    await refresh();
  };

  const handleResolve = async (em: EmergencyRecord) => {
    await transitionSosStatus(
      em.id,
      "RESOLVED",
      s.id,
      "admin",
      s.name,
      "Marked resolved by Disaster Operations Center."
    );
    await refresh();
  };

  const stats = [
    {
      label: "Open SOS Reports",
      val: activeEmergencies.length,
      sub: "Not yet resolved",
      tone: "bg-red-500/15 text-red-400",
    },
    {
      label: "Unassigned Critical",
      val: unassignedCritical.length,
      sub: "Needs immediate dispatch",
      tone: "bg-red-600/25 text-red-300",
    },
    {
      label: "Available Volunteers",
      val: volunteers.filter((v) => v.verified && !v.suspended && v.available && !v.busy).length,
      sub: `${volunteers.filter((v) => v.busy).length} currently busy`,
      tone: "bg-emerald-500/15 text-emerald-400",
    },
    {
      label: "Active Assignments",
      val: activeEmergencies.filter((e) => Boolean(e.assigned_volunteer_id)).length,
      sub: "Responders assigned/en route",
      tone: "bg-blue-500/15 text-blue-400",
    },
    {
      label: "Resolved",
      val: emergencies.filter((e) => e.status === "RESOLVED").length,
      sub: "Completed responses",
      tone: "bg-emerald-500/15 text-emerald-400",
    },
  ];

  const availableVerifiedVols = useMemo(() => {
    return volunteers
      .filter((v) => v.verified && !v.suspended)
      .map((v) => ({
        ...v,
        dist:
          selectedEmergency?.latitude != null &&
          selectedEmergency?.longitude != null &&
          v.latitude != null &&
          v.longitude != null
            ? haversineDistanceKm(
                selectedEmergency.latitude,
                selectedEmergency.longitude,
                v.latitude,
                v.longitude
              )
            : null,
      }))
      .sort((a, b) => (a.dist ?? 9999) - (b.dist ?? 9999));
  }, [selectedEmergency, volunteers]);

  const aiTargets = useMemo(() => selectAutoTargets(emergencies, aiCfg), [emergencies, aiCfg]);
  const aiPreview = useMemo(
    () =>
      aiTargets.map((em) => ({
        em,
        plan: planAssignment(em, volunteers, { strategy: aiCfg.strategy }),
      })),
    [aiTargets, volunteers, aiCfg.strategy]
  );
  const selectedAiPlan = useMemo(
    () =>
      selectedEmergency && !selectedEmergency.assigned_volunteer_id
        ? planAssignment(selectedEmergency, volunteers, { strategy: aiCfg.strategy })
        : null,
    [selectedEmergency, volunteers, aiCfg.strategy]
  );
  const aiAssignedCount = aiLog.filter((d) => d.outcome === "ASSIGNED").length;
  const eligibleNowCount = volunteers.filter(
    (v) => v.verified && v.active && !v.suspended && v.available && v.current_active_incidents < v.max_active_incidents
  ).length;

  const emptyLogisticsSection = (title: string) => (
    <div className="card p-5">
      <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400">{title}</h2>
      <p className="mt-2 text-xs text-slate-400">
        No external logistics inventory/routing feed is connected for this section yet. Live SOS incidents and volunteer dispatches are managed in Overview, Live SOS Reports, and Volunteer Teams.
      </p>
    </div>
  );

  const renderSosList = () => (
    <div className="card flex flex-col overflow-hidden">
      <div className="flex items-center justify-between border-b border-[#1f2c44] px-4 py-3">
        <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
          LIVE SOS REPORTS ({filteredEmergencies.length})
        </span>
        {unassignedCritical.length > 0 && (
          <span className="rounded bg-red-600/25 px-2 py-0.5 text-[10px] font-bold text-red-300">
            {unassignedCritical.length} ESCALATED
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-1 border-b border-[#1f2c44] p-2">
        {(["ALL", "UNASSIGNED", "CRITICAL", "HIGH", "MEDIUM", "LOW"] as const).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setSeverityFilter(f)}
            className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
              severityFilter === f
                ? "bg-blue-600 text-white"
                : "bg-[#16233a] text-slate-300 hover:bg-[#1d3358]"
            }`}
          >
            {f === "ALL" ? "All" : f === "UNASSIGNED" ? "Unassigned" : f}
          </button>
        ))}
      </div>

      <div className="max-h-[460px] divide-y divide-[#18243a] overflow-y-auto">
        {filteredEmergencies.length === 0 ? (
          <p className="p-5 text-center text-xs text-slate-400">No matching SOS reports.</p>
        ) : (
          filteredEmergencies.map((em) => {
            const highlightCritical =
              ACTIVE_STATUSES.has(em.status) &&
              !em.assigned_volunteer_id &&
              (em.severity === "CRITICAL" || em.escalated || em.status === "UNABLE_TO_ASSIGN");
            return (
              <div
                key={em.id}
                onClick={() => setSelectedId(em.id)}
                className={`cursor-pointer p-3 transition hover:bg-[#15213a] ${
                  highlightCritical ? "border-l-4 border-l-red-500 bg-red-950/15" : ""
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white">
                    {em.id} · {em.emergency_type}
                  </span>
                  <SeverityPill severity={em.severity} />
                </div>
                <p className="mt-1 truncate text-xs text-slate-300">
                  {em.location_text} · {em.requester_name}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span>
                    {em.people_affected} affected ·{" "}
                    {new Date(em.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                  <StatusPill status={em.status} />
                </div>
                {em.assigned_volunteer_name && (
                  <p className="mt-1 text-[11px] text-blue-300">
                    Responder: {em.assigned_volunteer_name}
                  </p>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#0a101c] text-[#d7e0ee]">
      {/* Mobile Sidebar Overlay */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex flex-col border-r border-[#1f2c44] bg-[#0c1423] transition-all lg:static ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        } ${collapsed ? "w-16" : "w-60"}`}
      >
        <div className="flex items-center gap-2 border-b border-[#1f2c44] p-3">
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded bg-blue-600 font-bold text-white">
            R
          </div>
          {!collapsed && (
            <div>
              <div className="font-bold tracking-wide text-white">RESQFLOW</div>
              <div className="text-[10px] text-slate-400">SW-01 · Relief Dispatch Center</div>
            </div>
          )}
        </div>

        <nav className="flex-1 space-y-1 p-2">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setPage(id);
                setSidebarOpen(false);
              }}
              className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left text-xs font-medium transition ${
                page === id
                  ? "border-blue-500/40 bg-blue-600/20 text-blue-200"
                  : "border-transparent text-slate-400 hover:bg-[#15213a] hover:text-slate-200"
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              {!collapsed && <span>{label}</span>}
            </button>
          ))}
        </nav>
      </aside>

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center gap-3 border-b border-[#1f2c44] bg-[#0c1423] px-4 py-2.5">
          <button
            type="button"
            onClick={() => setSidebarOpen(true)}
            className="btn2 !p-2 lg:hidden"
            aria-label="Open menu"
          >
            <Menu className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="btn2 hidden !p-2 lg:inline-flex"
            aria-label="Toggle sidebar"
          >
            <Menu className="h-4 w-4" />
          </button>

          <div className="mr-auto">
            <div className="text-sm font-bold text-white">Disaster Operations Center</div>
            <div className="text-[11px] text-slate-400">{clock}</div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search SOS or volunteer…"
              className="w-44 rounded-md border border-[#1f2c44] bg-[#111a2b] py-1.5 pl-8 pr-3 text-xs outline-none focus:border-blue-500 sm:w-60"
            />
          </div>

          <button
            type="button"
            onClick={() => updateAiCfg({ enabled: !aiCfg.enabled })}
            title="When ON, the AI assigns the nearest eligible volunteer to every waiting SOS"
            className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-semibold transition ${
              aiCfg.enabled
                ? "border-emerald-500/60 bg-emerald-600/20 text-emerald-200"
                : "border-[#1f2c44] bg-[#111a2b] text-slate-400 hover:text-slate-200"
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            AI Auto-Dispatch: {aiCfg.enabled ? "ON" : "OFF"}
          </button>

          <ModeBanner />
          <SosAudioControl compact />
          <NotificationBell userId={s.id} role="admin" />

          <div className="flex items-center gap-2">
            <div className="grid h-8 w-8 place-items-center rounded-full bg-blue-600 text-xs font-bold text-white">
              {s.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="hidden leading-tight sm:block">
              <div className="text-xs font-semibold text-white">{s.name}</div>
              <div className="text-[10px] text-slate-400">Admin</div>
            </div>
            <button type="button" onClick={logout} className="btn2 !px-3 !py-1.5 text-xs">
              Log out
            </button>
          </div>
        </header>

        <main className="flex-1 space-y-4 overflow-y-auto p-4">
          {errorMsg && (
            <div className="rounded-lg border border-red-500/50 bg-red-950/50 p-3 text-xs text-red-200">
              {errorMsg}
            </div>
          )}

          {unassignedCritical.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/60 bg-red-950/35 px-4 py-3 text-xs text-red-100">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-red-400" />
                <span>
                  <strong>{unassignedCritical.length} unassigned / escalated SOS incident(s)</strong> require immediate volunteer assignment or 112 escalation.
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(unassignedCritical[0].id)}
                className="rounded-lg bg-red-600 px-3 py-1.5 font-bold text-white hover:bg-red-500"
              >
                Inspect Top Incident
              </button>
            </div>
          )}

          {(page === "ov" || page === "sos") && (
            <>
              {page === "ov" && (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                  {stats.map((st) => (
                    <div key={st.label} className="card p-3.5">
                      <span className={`inline-block rounded-lg p-1.5 text-xs font-bold ${st.tone}`}>
                        <Activity className="h-4 w-4" />
                      </span>
                      <div className="mt-2 text-2xl font-bold tabular-nums text-white">{st.val}</div>
                      <div className="text-xs font-semibold text-slate-200">{st.label}</div>
                      <div className="text-[11px] text-slate-500">{st.sub}</div>
                    </div>
                  ))}
                </div>
              )}

              <div className="grid gap-4 xl:grid-cols-3">
                <div className={page === "ov" ? "xl:col-span-2" : "xl:col-span-2 order-2"}>
                  <div className="card p-3">
                    <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400">
                      <span>OPERATIONS MAP (SOS & VERIFIED VOLUNTEERS)</span>
                      <span>
                        {activeEmergencies.filter((e) => e.latitude == null).length} open without GPS
                      </span>
                    </div>
                    <EmergencyMap
                      markers={mapMarkers}
                      heightClass="h-[430px]"
                      showGoogleMapsFallback={false}
                    />
                  </div>
                </div>
                <div className={page === "ov" ? "" : "order-1"}>{renderSosList()}</div>
              </div>
            </>
          )}

          {page === "ai" && (
            <div className="space-y-4">
              <div className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-slate-300">
                      <Sparkles className="h-4 w-4 text-emerald-400" /> AI Dispatch Control
                    </h2>
                    <p className="mt-1 max-w-xl text-xs text-slate-400">
                      When ON, every waiting SOS (most severe first) is assigned to the nearest volunteer who is
                      verified, available, sharing live GPS, has the right skills and has free capacity. Works while
                      this dashboard is open.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => updateAiCfg({ enabled: !aiCfg.enabled })}
                    className={`rounded-lg px-4 py-2 text-xs font-bold ${
                      aiCfg.enabled ? "bg-emerald-600 text-white hover:bg-emerald-500" : "bg-[#1d3358] text-slate-200 hover:bg-[#25417a]"
                    }`}
                  >
                    {aiCfg.enabled ? "Auto-Dispatch is ON" : "Turn Auto-Dispatch ON"}
                  </button>
                </div>

                <div className="mt-4 grid gap-3 text-xs md:grid-cols-3">
                  <label className="space-y-1">
                    <span className="text-slate-400">How to pick</span>
                    <select
                      value={aiCfg.strategy}
                      onChange={(e) => updateAiCfg({ strategy: e.target.value as AiDispatchConfig["strategy"] })}
                      className="w-full rounded-lg border border-[#1f2c44] bg-[#111a2b] px-2.5 py-2 text-white outline-none focus:border-blue-500"
                    >
                      <option value="nearest">Nearest eligible volunteer</option>
                      <option value="balanced">Balanced (distance + skills + workload)</option>
                    </select>
                  </label>
                  <label className="flex items-start gap-2 rounded-lg bg-[#0c1423] p-3">
                    <input
                      type="checkbox"
                      checked={aiCfg.takeOverOffers}
                      onChange={(e) => updateAiCfg({ takeOverOffers: e.target.checked })}
                      className="mt-0.5"
                    />
                    <span className="text-slate-300">
                      Assign immediately, don't wait for the volunteer's accept window
                      <span className="block text-[11px] text-slate-500">
                        Cancels the pending offer and assigns directly.
                      </span>
                    </span>
                  </label>
                  <div className="flex items-end">
                    <button
                      type="button"
                      disabled={aiRunning || aiTargets.length === 0}
                      onClick={() => void handleAiRunNow()}
                      className="btn w-full !py-2 text-xs"
                    >
                      <Zap className="mr-1 inline h-3.5 w-3.5" />
                      {aiRunning ? "Assigning…" : `Run now (${aiTargets.length} waiting)`}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                {[
                  { label: "Waiting for assignment", val: aiTargets.length },
                  { label: "Eligible volunteers now", val: eligibleNowCount },
                  { label: "Assigned by AI", val: aiAssignedCount },
                  { label: "Mode", val: aiCfg.enabled ? "Automatic" : "Paused" },
                ].map((c) => (
                  <div key={c.label} className="card p-3.5">
                    <div className="text-2xl font-bold tabular-nums text-white">{c.val}</div>
                    <div className="text-xs text-slate-400">{c.label}</div>
                  </div>
                ))}
              </div>

              <div className="grid gap-4 xl:grid-cols-2">
                <div className="card p-4">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Waiting queue (AI preview)
                  </h3>
                  <div className="mt-3 space-y-2">
                    {aiPreview.length === 0 && (
                      <p className="text-xs text-slate-400">No SOS is waiting for a volunteer.</p>
                    )}
                    {aiPreview.map(({ em, plan }) => (
                      <div
                        key={em.id}
                        onClick={() => setSelectedId(em.id)}
                        className="cursor-pointer rounded-lg border border-[#1f2c44] bg-[#0c1423] p-3 text-xs hover:border-blue-500/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white">
                            {em.id} · {em.emergency_type}
                          </span>
                          <SeverityPill severity={em.severity} />
                        </div>
                        <p className="mt-1 text-slate-400">{em.location_text}</p>
                        <p className={`mt-1.5 ${plan.best ? "text-emerald-300" : "text-amber-300"}`}>
                          {plan.best
                            ? `AI pick: ${plan.best.volunteer.name}${plan.best.distanceKm != null ? ` · ${plan.best.distanceKm.toFixed(1)} km` : ""}`
                            : plan.explanation}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="card p-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">AI decision log</h3>
                    {aiLog.length > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          clearAiLog();
                          setAiLog([]);
                        }}
                        className="text-[11px] text-slate-500 hover:text-slate-300"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <ol className="mt-3 max-h-[420px] space-y-2 overflow-y-auto pr-1">
                    {aiLog.length === 0 && <li className="text-xs text-slate-400">No AI decisions yet.</li>}
                    {aiLog.map((d) => (
                      <li key={d.id} className="rounded-lg border border-[#1f2c44] bg-[#0c1423] p-2.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-200">
                            {d.emergency_id} ·{" "}
                            <span
                              className={
                                d.outcome === "ASSIGNED"
                                  ? "text-emerald-300"
                                  : d.outcome === "FAILED"
                                  ? "text-red-300"
                                  : "text-amber-300"
                              }
                            >
                              {d.outcome === "ASSIGNED"
                                ? `Assigned ${d.volunteer_name}`
                                : d.outcome === "NO_MATCH"
                                ? "No eligible volunteer"
                                : d.outcome === "NO_GPS"
                                ? "No GPS on SOS"
                                : "Assignment failed"}
                            </span>
                          </span>
                          <span className="text-slate-500">{new Date(d.at).toLocaleTimeString()}</span>
                        </div>
                        <p className="mt-0.5 text-slate-400">{d.explanation}</p>
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </div>
          )}

          {page === "ops" && (
            <div className="space-y-4">
              <div className="card p-4">
                <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400">
                  ACTIVE DISPATCH OPERATIONS ({activeEmergencies.length})
                </h2>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  {activeEmergencies.map((em) => (
                    <div
                      key={em.id}
                      onClick={() => setSelectedId(em.id)}
                      className="cursor-pointer rounded-xl border border-[#1f2c44] bg-[#0c1423] p-4 hover:border-blue-500/50"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-white">
                          {em.id} · {em.emergency_type}
                        </span>
                        <StatusPill status={em.status} />
                      </div>
                      <p className="mt-1 text-xs text-slate-400">
                        {em.location_text} · {em.people_affected} affected
                      </p>
                      <p className="mt-1 text-xs text-blue-300">
                        Responder: {em.assigned_volunteer_name || "Unassigned"}
                      </p>
                    </div>
                  ))}
                  {activeEmergencies.length === 0 && (
                    <p className="text-xs text-slate-400">No active emergencies right now.</p>
                  )}
                </div>
              </div>
              {emptyLogisticsSection("ACTIVE RELIEF MISSIONS")}
            </div>
          )}

          {page === "route" && <RouteOptimizerPanel emergencies={emergencies} />}
          {page === "wh" && <WarehousePanel />}

          {page === "team" && (
            <div className="space-y-4">
              <VolunteerMovementPanel volunteers={volunteers} emergencies={activeEmergencies} />

              {/* Verify / Suspend Actions table */}
              <div className="card p-4">
                <div className="mb-3">
                  <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400">
                    ADMIN ACTIONS — VERIFY / SUSPEND
                  </h2>
                  <p className="text-xs text-slate-400">
                    Approve or suspend volunteer accounts. Changes take effect immediately.
                  </p>
                </div>
                {volunteers.length === 0 ? (
                  <p className="py-6 text-center text-xs text-slate-400">
                    No volunteers registered yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#1f2c44] text-[11px] uppercase text-slate-400">
                        <tr>
                          <th className="py-2 pr-3">Volunteer</th>
                          <th className="py-2 pr-3">Verification</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 pr-3">Skills</th>
                          <th className="py-2 pr-3">Workload</th>
                          <th className="py-2 pr-3">Location</th>
                          <th className="py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#18243a]">
                        {volunteers.map((v) => (
                          <tr key={v.user_id}>
                            <td className="py-2.5 pr-3">
                              <div className="font-semibold text-white">{v.name}</div>
                              <div className="text-[11px] text-slate-400">{v.email || v.phone || v.user_id}</div>
                            </td>
                            <td className="py-2.5 pr-3">
                              {v.suspended ? (
                                <span className="rounded border border-red-500/50 bg-red-500/15 px-2 py-0.5 text-[10px] font-bold text-red-300">
                                  Suspended
                                </span>
                              ) : v.verified ? (
                                <span className="inline-flex items-center gap-1 rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                                  <ShieldCheck className="h-3 w-3" /> Verified
                                </span>
                              ) : (
                                <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                                  Pending
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3">
                              {!v.available ? (
                                <span className="text-slate-400">Offline</span>
                              ) : v.busy ? (
                                <span className="text-amber-300">Busy</span>
                              ) : (
                                <span className="text-emerald-300">Available</span>
                              )}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-300">
                              {v.skills.join(", ") || "None"}
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums">
                              {v.current_active_incidents}/{v.max_active_incidents}
                            </td>
                            <td className="py-2.5 pr-3 text-slate-400">
                              {v.latitude != null
                                ? `${v.latitude.toFixed(3)}, ${v.longitude?.toFixed(3)}`
                                : "No GPS"}
                            </td>
                            <td className="py-2.5">
                              <div className="flex flex-wrap gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleVerifyVolunteer(v, !v.verified)}
                                  className="rounded border border-blue-500/40 bg-blue-600/20 px-2 py-1 text-[11px] font-semibold text-blue-200 hover:bg-blue-600/35"
                                >
                                  {v.verified ? "Unverify" : "Verify"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleSuspendVolunteer(v, !v.suspended)}
                                  className="rounded border border-red-500/40 bg-red-950/40 px-2 py-1 text-[11px] font-semibold text-red-200 hover:bg-red-900/50"
                                >
                                  {v.suspended ? "Unsuspend" : "Suspend"}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}

          {page === "an" && (
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="card p-4">
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
                  OPEN REPORTS BY SEVERITY
                </h3>
                {(["CRITICAL", "HIGH", "MEDIUM", "LOW"] as EmergencySeverity[]).map((sev) => {
                  const cnt = activeEmergencies.filter((e) => e.severity === sev).length;
                  const pct = (cnt / Math.max(1, activeEmergencies.length)) * 100;
                  return (
                    <div key={sev} className="mb-3">
                      <div className="mb-1 flex justify-between text-xs">
                        <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${SEVERITY_BADGE[sev]}`}>{sev}</span>
                        <span>{cnt}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded bg-[#1b2840]">
                        <div className="h-full bg-blue-500" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="card p-4">
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-slate-400">
                  ALL INCIDENTS BY WORKFLOW STATUS
                </h3>
                {Array.from(new Set(emergencies.map((e) => e.status))).map((st) => {
                  const cnt = emergencies.filter((e) => e.status === st).length;
                  const pct = (cnt / Math.max(1, emergencies.length)) * 100;
                  return (
                    <div key={st} className="mb-3">
                      <div className="mb-1 flex justify-between text-xs">
                        <span>{st}</span>
                        <span>{cnt}</span>
                      </div>
                      <div className="h-2 overflow-hidden rounded bg-[#1b2840]">
                        <div className="h-full bg-emerald-500" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
                {emergencies.length === 0 && (
                  <p className="text-xs text-slate-400">No SOS records yet.</p>
                )}
              </div>
            </div>
          )}

          {page === "set" && (
            <div className="card max-w-xl space-y-3 p-5 text-xs">
              <h2 className="text-sm font-bold text-white">System & Realtime Configuration</h2>
              <div>
                Backend Mode:{" "}
                <strong className={isSupabaseConfigured() ? "text-emerald-300" : "text-amber-300"}>
                  {isSupabaseConfigured()
                    ? "Supabase Realtime + PostgreSQL RPCs"
                    : "Local Development Fallback (Single-Browser localStorage)"}
                </strong>
              </div>
              <div>Offer Response Window: {getSupabaseConfig().offerTimeoutSec} seconds</div>
              {pushInfo && (
                <div className="rounded-lg border border-[#1f2c44] bg-[#0c1423] p-3 space-y-1">
                  <div className="font-semibold text-slate-200">Push Notification Readiness</div>
                  <div>Service Worker: {pushInfo.serviceWorkerRegistered ? "Registered (/sw.js)" : "Not active"}</div>
                  <div>VAPID Public Key: {pushInfo.vapidConfigured ? "Configured" : "Not configured (in-app realtime alerts active)"}</div>
                  <div>Browser Permission: {pushInfo.permission}</div>
                </div>
              )}
              <button type="button" onClick={() => void refresh()} className="btn text-xs">
                Refresh Data Now
              </button>
            </div>
          )}
        </main>
      </div>

      {/* Incident Detail & Manual Dispatch Modal */}
      {selectedEmergency && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/75 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedId(null);
          }}
        >
          <div className="card max-h-[90vh] w-full max-w-2xl overflow-y-auto p-5 text-xs">
            <div className="flex items-start justify-between gap-2 border-b border-[#1f2c44] pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold text-white">
                    {selectedEmergency.id} · {selectedEmergency.emergency_type}
                  </h2>
                  <SeverityPill severity={selectedEmergency.severity} />
                  <StatusPill status={selectedEmergency.status} />
                </div>
                <p className="mt-1 text-slate-400">
                  Reported by {selectedEmergency.requester_name}
                  {selectedEmergency.requester_phone ? ` (${selectedEmergency.requester_phone})` : ""} ·{" "}
                  <Clock className="inline h-3 w-3" />{" "}
                  {new Date(selectedEmergency.created_at).toLocaleString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedId(null)}
                className="rounded p-1 text-slate-400 hover:bg-[#16233a] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5 rounded-lg bg-[#0c1423] p-3">
                <div>
                  <span className="text-slate-400">Location:</span>{" "}
                  <strong className="text-slate-100">{selectedEmergency.location_text}</strong>
                </div>
                <div>
                  <span className="text-slate-400">GPS Status:</span>{" "}
                  {selectedEmergency.latitude != null
                    ? `${selectedEmergency.latitude.toFixed(5)}, ${selectedEmergency.longitude?.toFixed(5)} (${selectedEmergency.location_status}${selectedEmergency.accuracy ? `, ±${Math.round(selectedEmergency.accuracy)}m` : ""})`
                    : selectedEmergency.location_status}
                </div>
                <div>
                  <span className="text-slate-400">People Affected:</span>{" "}
                  {selectedEmergency.people_affected}
                </div>
                <div>
                  <span className="text-slate-400">Assigned Responder:</span>{" "}
                  {selectedEmergency.assigned_volunteer_name || "Unassigned"}
                </div>
                {selectedEmergency.description && (
                  <div className="pt-1 text-slate-200">
                    <span className="text-slate-400">Message:</span> {selectedEmergency.description}
                  </div>
                )}
              </div>

              {/* Manual Assign / Reassign Verified Volunteer */}
              {ACTIVE_STATUSES.has(selectedEmergency.status) && (
                <div className="space-y-2 rounded-lg bg-[#0c1423] p-3">
                  {!selectedEmergency.assigned_volunteer_id && selectedAiPlan && (
                    <div className="space-y-1.5 rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-2.5">
                      <div className="flex items-center gap-1.5 font-semibold text-emerald-200">
                        <Sparkles className="h-3.5 w-3.5" /> AI recommendation
                      </div>
                      <p className="text-slate-300">{selectedAiPlan.explanation}</p>
                      <button
                        type="button"
                        disabled={!selectedAiPlan.best || aiRunning}
                        onClick={() => void handleAiAssignSelected()}
                        className="btn w-full !py-2 text-xs"
                      >
                        {aiRunning
                          ? "Assigning…"
                          : selectedAiPlan.best
                          ? `AI Assign ${selectedAiPlan.best.volunteer.name}`
                          : "No volunteer to assign"}
                      </button>
                    </div>
                  )}
                  <div className="font-semibold text-white">Manual Assign / Reassign Volunteer</div>
                  <select
                    value={assignVolId}
                    onChange={(e) => setAssignVolId(e.target.value)}
                    className="w-full rounded-lg border border-[#1f2c44] bg-[#111a2b] px-2.5 py-2 text-xs text-white outline-none focus:border-blue-500"
                  >
                    <option value="">Select verified volunteer…</option>
                    {availableVerifiedVols.map((v) => (
                      <option key={v.user_id} value={v.user_id}>
                        {v.name} ({v.busy ? "Busy" : v.available ? "Available" : "Offline"}
                        {v.dist != null ? ` · ${v.dist.toFixed(1)} km` : ""})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!assignVolId}
                    onClick={() => void handleManualAssign()}
                    className="btn w-full !py-2 text-xs"
                  >
                    Assign Selected Responder
                  </button>

                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleMarkExternal112(selectedEmergency)}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-red-500/50 bg-red-950/40 px-2.5 py-1.5 font-semibold text-red-200 hover:bg-red-900/50"
                    >
                      <PhoneCall className="h-3.5 w-3.5" />
                      {selectedEmergency.requires_external_services
                        ? "112 Escalated"
                        : "Flag External 112"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleResolve(selectedEmergency)}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 font-semibold text-white hover:bg-emerald-500"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Mark Resolved
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Incident Activity Timeline */}
            <div className="mt-4">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-400">
                Incident Activity Timeline
              </h3>
              <ol className="max-h-52 space-y-2 overflow-y-auto pr-1">
                {selectedEvents.map((ev) => (
                  <li key={ev.id} className="rounded-lg border border-[#1f2c44] bg-[#0c1423] p-2.5">
                    <div className="flex justify-between">
                      <span className="font-semibold text-slate-200">
                        {ev.event_type} · {ev.actor_name || ev.actor_role}
                      </span>
                      <span className="text-slate-500">
                        {new Date(ev.created_at).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="mt-0.5 text-slate-400">{ev.message}</p>
                  </li>
                ))}
                {selectedEvents.length === 0 && (
                  <li className="text-slate-400">No events recorded yet.</li>
                )}
              </ol>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
