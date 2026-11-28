import { useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  FlaskConical,
  Package,
  Plus,
  RotateCcw,
  Truck,
  Warehouse,
} from "lucide-react";
import EmergencyMap, { MapMarker } from "./EmergencyMap";
import {
  dispatchDemoSupplyRequest,
  getLowStockAlerts,
  getStockStatus,
  loadDemoWarehouseState,
  markDemoMovementDelivered,
  resetDemoWarehouseState,
  restockDemoItem,
  WarehouseDemoState,
} from "../services/warehouseDemo";

export default function WarehousePanel() {
  const [demoMode, setDemoMode] = useState<boolean>(false);
  const [demoState, setDemoState] = useState<WarehouseDemoState>(() =>
    loadDemoWarehouseState()
  );
  const [selectedHubId, setSelectedHubId] = useState<string>("ALL");
  const [err, setErr] = useState<string>("");

  const enterDemo = () => {
    setErr("");
    setDemoState(loadDemoWarehouseState());
    setDemoMode(true);
  };

  const exitDemo = () => {
    setErr("");
    setDemoMode(false);
  };

  const handleReset = () => {
    setErr("");
    setDemoState(resetDemoWarehouseState());
  };

  const handleDispatch = (requestId: string) => {
    setErr("");
    try {
      setDemoState((prev) => dispatchDemoSupplyRequest(prev, requestId));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not dispatch demo request.");
    }
  };

  const handleRestock = (itemId: string) => {
    setErr("");
    setDemoState((prev) => restockDemoItem(prev, itemId, 25));
  };

  const handleDeliverMovement = (movementId: string) => {
    setErr("");
    setDemoState((prev) => markDemoMovementDelivered(prev, movementId));
  };

  if (!demoMode) {
    return (
      <div className="card space-y-4 p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <Warehouse className="h-5 w-5 text-blue-400" />
              <h2 className="text-base font-bold text-white">WAREHOUSE INVENTORY & LOGISTICS</h2>
            </div>
            <p className="max-w-2xl text-xs text-slate-400">
              No live external warehouse feed is connected to this environment yet. Real warehouse storage remains untouched.
            </p>
            <p className="text-xs text-slate-300">
              For project evaluation, launch the isolated <strong>External Demo Mode</strong> to explore sample hubs, inventory levels, low-stock alerts, supply dispatch requests, and incoming/outgoing movements.
            </p>
          </div>

          <button
            type="button"
            onClick={enterDemo}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-bold text-white shadow-lg transition hover:bg-amber-500"
          >
            <FlaskConical className="h-4 w-4" />
            Launch Demo Mode
          </button>
        </div>
      </div>
    );
  }

  const lowStockItems = getLowStockAlerts(demoState);
  const filteredInventory =
    selectedHubId === "ALL"
      ? demoState.inventory
      : demoState.inventory.filter((i) => i.hubId === selectedHubId);

  const hubMarkers: MapMarker[] = demoState.hubs.map((h) => ({
    id: h.id,
    lat: h.latitude,
    lng: h.longitude,
    label: `DEMO HUB · ${h.name} (${h.capacityPercent}% full)`,
    kind: "warehouse",
  }));

  return (
    <div className="space-y-4">
      {/* Demo Mode Isolation Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/60 bg-amber-950/35 px-4 py-3 text-xs text-amber-100">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 font-bold text-amber-200">
            <FlaskConical className="h-4 w-4 text-amber-400" />
            DEMO MODE ACTIVE · SIMULATED WAREHOUSE DATA
          </div>
          <p className="text-[11px] text-amber-200/80">
            {demoState.scenarioTitle} — {demoState.sourceNotice}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/50 bg-[#16233a] px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-[#1d3358]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Demo
          </button>
          <button
            type="button"
            onClick={exitDemo}
            className="rounded-lg bg-slate-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-600"
          >
            Exit Demo Mode
          </button>
        </div>
      </div>

      {err && (
        <div role="alert" className="rounded-lg border border-red-500/50 bg-red-950/50 p-3 text-xs text-red-200">
          {err}
        </div>
      )}

      {/* Low-Stock Alerts Strip */}
      {lowStockItems.length > 0 && (
        <div className="rounded-xl border border-red-500/50 bg-red-950/25 p-3.5 text-xs">
          <div className="flex items-center gap-2 font-bold text-red-200">
            <AlertTriangle className="h-4 w-4 text-red-400" />
            Low-Stock Demo Alerts ({lowStockItems.length} item(s) at or below threshold)
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {lowStockItems.map((item) => (
              <span
                key={item.id}
                className="inline-flex items-center gap-2 rounded-lg border border-red-500/40 bg-[#0c1423] px-2.5 py-1 text-[11px] text-red-100"
              >
                <span>
                  {item.name}: <strong>{item.quantity}</strong> {item.unit} (min {item.minThreshold})
                </span>
                <button
                  type="button"
                  onClick={() => handleRestock(item.id)}
                  className="rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-500"
                >
                  +25 Restock
                </button>
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Hubs + Hub Map */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-2.5">
          {demoState.hubs.map((hub) => (
            <button
              key={hub.id}
              type="button"
              onClick={() =>
                setSelectedHubId((prev) => (prev === hub.id ? "ALL" : hub.id))
              }
              className={`card w-full p-3.5 text-left text-xs transition ${
                selectedHubId === hub.id
                  ? "border-amber-400 bg-amber-950/20"
                  : "hover:border-blue-500/40"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">{hub.name}</span>
                <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                  DEMO HUB
                </span>
              </div>
              <p className="mt-0.5 text-slate-400">
                {hub.region} · Lead: {hub.manager}
              </p>
              <div className="mt-2 flex items-center gap-2">
                <div className="h-1.5 flex-1 overflow-hidden rounded bg-[#1b2840]">
                  <div
                    className="h-full bg-amber-400"
                    style={{ width: `${hub.capacityPercent}%` }}
                  />
                </div>
                <span className="tabular-nums text-[11px] text-slate-300">
                  {hub.capacityPercent}% capacity
                </span>
              </div>
            </button>
          ))}
        </div>

        <div className="card p-3 lg:col-span-2">
          <div className="mb-2 flex items-center justify-between text-xs font-bold uppercase tracking-wider text-slate-400">
            <span>SIMULATED WAREHOUSE LOCATIONS</span>
            <button
              type="button"
              onClick={() => setSelectedHubId("ALL")}
              className="text-[11px] text-blue-400 hover:underline"
            >
              {selectedHubId === "ALL" ? "Showing All Hubs" : "Show All Hubs"}
            </button>
          </div>
          <EmergencyMap
            markers={hubMarkers}
            heightClass="h-[245px]"
            showGoogleMapsFallback={false}
          />
        </div>
      </div>

      {/* Inventory & Relief Supply Requests */}
      <div className="grid gap-4 xl:grid-cols-3">
        <section className="card p-4 text-xs xl:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-2 font-bold uppercase tracking-wider text-slate-300">
              <Package className="h-4 w-4 text-blue-400" />
              Demo Stock Availability ({filteredInventory.length} items)
            </h3>
            <span className="text-[11px] text-slate-400">Simulated inventory</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b border-[#1f2c44] text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Hub</th>
                  <th className="py-2 pr-3">Quantity</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#18243a]">
                {filteredInventory.map((item) => {
                  const st = getStockStatus(item);
                  const hubName =
                    demoState.hubs.find((h) => h.id === item.hubId)?.name.split(" ")[0] ??
                    item.hubId;
                  return (
                    <tr key={item.id}>
                      <td className="py-2 pr-3 font-semibold text-white">{item.name}</td>
                      <td className="py-2 pr-3 text-slate-400">{item.category}</td>
                      <td className="py-2 pr-3 text-slate-300">{hubName}</td>
                      <td className="py-2 pr-3 tabular-nums font-bold text-white">
                        {item.quantity} {item.unit}
                      </td>
                      <td className="py-2 pr-3">
                        <span
                          className={`rounded border px-2 py-0.5 text-[10px] font-bold ${
                            st === "Critical"
                              ? "border-red-500/50 bg-red-500/15 text-red-300"
                              : st === "Low"
                              ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                              : "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          }`}
                        >
                          {st}
                        </span>
                      </td>
                      <td className="py-2">
                        <button
                          type="button"
                          onClick={() => handleRestock(item.id)}
                          className="inline-flex items-center gap-1 rounded border border-blue-500/40 bg-blue-600/20 px-2 py-1 text-[11px] font-semibold text-blue-200 hover:bg-blue-600/35"
                        >
                          <Plus className="h-3 w-3" />
                          Restock +25
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Disaster Relief Supply Requests */}
        <section className="card p-4 text-xs">
          <h3 className="mb-3 font-bold uppercase tracking-wider text-slate-300">
            Demo Disaster Supply Requests
          </h3>
          <div className="space-y-2.5">
            {demoState.requests.map((req) => (
              <div
                key={req.id}
                className="rounded-lg border border-[#1f2c44] bg-[#0c1423] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-white">
                    {req.id} · {req.emergencyType}
                  </span>
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                      req.priority === "CRITICAL"
                        ? "border-red-500/50 bg-red-500/15 text-red-300"
                        : "border-amber-500/50 bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {req.priority}
                  </span>
                </div>
                <p className="mt-1 text-slate-300">
                  Needs <strong>{req.requestedQty} {req.unit}</strong> of {req.itemName}
                </p>
                <p className="text-[11px] text-slate-400">{req.location}</p>
                <div className="mt-2.5 flex items-center justify-between">
                  {req.status === "DISPATCHED" ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Dispatched
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleDispatch(req.id)}
                      className="btn !px-3 !py-1.5 text-[11px]"
                    >
                      Dispatch Supplies
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Incoming & Outgoing Logistics Movements */}
      <section className="card p-4 text-xs">
        <h3 className="mb-3 flex items-center gap-2 font-bold uppercase tracking-wider text-slate-300">
          <Truck className="h-4 w-4 text-emerald-400" />
          Simulated Incoming & Outgoing Logistics Movements
        </h3>
        <div className="grid gap-2 md:grid-cols-2">
          {demoState.movements.map((mov) => (
            <div
              key={mov.id}
              className="flex items-center justify-between gap-3 rounded-lg border border-[#1f2c44] bg-[#0c1423] p-3"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-semibold text-white">
                  {mov.direction === "INCOMING" ? (
                    <ArrowDownLeft className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <ArrowUpRight className="h-3.5 w-3.5 text-amber-400" />
                  )}
                  <span>
                    {mov.direction}: {mov.quantity} {mov.unit} {mov.itemName}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-400">
                  {mov.origin} → {mov.destination} ({mov.carrier})
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span
                  className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${
                    mov.status === "Delivered"
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                      : "border-blue-500/40 bg-blue-500/15 text-blue-300"
                  }`}
                >
                  {mov.status}
                </span>
                {mov.status !== "Delivered" && (
                  <button
                    type="button"
                    onClick={() => handleDeliverMovement(mov.id)}
                    className="rounded border border-emerald-500/40 bg-emerald-600/20 px-2 py-1 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-600/35"
                  >
                    Mark Delivered
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
