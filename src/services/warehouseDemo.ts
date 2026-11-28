// Warehouse External Demo Mode
// Completely isolated from real warehouse records (REAL_WAREHOUSE_KEY vs DEMO_WAREHOUSE_KEY).
// All demo data is clearly labeled as a local simulation for evaluation purposes.

export interface WarehouseHub {
  id: string;
  name: string;
  region: string;
  latitude: number;
  longitude: number;
  capacityPercent: number;
  manager: string;
}

export interface WarehouseItem {
  id: string;
  hubId: string;
  name: string;
  category: "Medical" | "Water & Food" | "Shelter" | "Rescue Gear" | "Power";
  quantity: number;
  minThreshold: number;
  unit: string;
  updatedAt: string;
}

export interface SupplyMovement {
  id: string;
  direction: "INCOMING" | "OUTGOING";
  itemName: string;
  quantity: number;
  unit: string;
  origin: string;
  destination: string;
  carrier: string;
  status: "In Transit" | "Delivered" | "Scheduled";
  timestamp: string;
}

export interface SupplyRequest {
  id: string;
  emergencyType: string;
  location: string;
  itemId: string;
  itemName: string;
  requestedQty: number;
  unit: string;
  priority: "CRITICAL" | "HIGH" | "MEDIUM";
  status: "PENDING" | "DISPATCHED";
  requestedAt: string;
}

export interface WarehouseDemoState {
  scenarioTitle: string;
  sourceNotice: string;
  hubs: WarehouseHub[];
  inventory: WarehouseItem[];
  movements: SupplyMovement[];
  requests: SupplyRequest[];
}

export const REAL_WAREHOUSE_KEY = "rf_warehouses_real_v1";
export const DEMO_WAREHOUSE_KEY = "rf_warehouses_demo_v1";

export function createInitialWarehouseDemoState(nowMs = Date.now()): WarehouseDemoState {
  const iso = (offsetMin: number) => new Date(nowMs - offsetMin * 60_000).toISOString();

  return {
    scenarioTitle: "Monsoon Flash-Flood & Landslide Relief Scenario (Simulated Demo)",
    sourceNotice:
      "Simulated internal disaster-logistics dataset for evaluation. Isolated from real warehouse records.",
    hubs: [
      {
        id: "HUB-NORTH",
        name: "North Valley Relief Hub",
        region: "Dehradun Sector A",
        latitude: 30.3165,
        longitude: 78.0322,
        capacityPercent: 78,
        manager: "K. Deshmukh",
      },
      {
        id: "HUB-CENTRAL",
        name: "Central Medical & Trauma Depot",
        region: "New Delhi Base",
        latitude: 28.6139,
        longitude: 77.209,
        capacityPercent: 64,
        manager: "Dr. S. Kulkarni",
      },
      {
        id: "HUB-RIVER",
        name: "Rishikesh Rapid Staging Cache",
        region: "Riverbank Zone 3",
        latitude: 30.0869,
        longitude: 78.2676,
        capacityPercent: 45,
        manager: "M. Rawat",
      },
    ],
    inventory: [
      {
        id: "INV-01",
        hubId: "HUB-CENTRAL",
        name: "Trauma & First Aid Kits",
        category: "Medical",
        quantity: 18,
        minThreshold: 25,
        unit: "kits",
        updatedAt: iso(12),
      },
      {
        id: "INV-02",
        hubId: "HUB-NORTH",
        name: "Clean Drinking Water Packs",
        category: "Water & Food",
        quantity: 340,
        minThreshold: 120,
        unit: "cases",
        updatedAt: iso(25),
      },
      {
        id: "INV-03",
        hubId: "HUB-RIVER",
        name: "Swiftwater Life Jackets",
        category: "Rescue Gear",
        quantity: 9,
        minThreshold: 15,
        unit: "vests",
        updatedAt: iso(8),
      },
      {
        id: "INV-04",
        hubId: "HUB-NORTH",
        name: "Waterproof Relief Tarpaulins",
        category: "Shelter",
        quantity: 145,
        minThreshold: 60,
        unit: "sheets",
        updatedAt: iso(40),
      },
      {
        id: "INV-05",
        hubId: "HUB-CENTRAL",
        name: "Ready-to-Eat Meal Rations",
        category: "Water & Food",
        quantity: 520,
        minThreshold: 200,
        unit: "packs",
        updatedAt: iso(18),
      },
      {
        id: "INV-06",
        hubId: "HUB-RIVER",
        name: "Portable 5kVA Generators",
        category: "Power",
        quantity: 4,
        minThreshold: 6,
        unit: "units",
        updatedAt: iso(55),
      },
      {
        id: "INV-07",
        hubId: "HUB-NORTH",
        name: "Water Purification Tablets",
        category: "Water & Food",
        quantity: 90,
        minThreshold: 50,
        unit: "boxes",
        updatedAt: iso(30),
      },
    ],
    movements: [
      {
        id: "MOV-101",
        direction: "OUTGOING",
        itemName: "Swiftwater Life Jackets",
        quantity: 12,
        unit: "vests",
        origin: "Rishikesh Rapid Staging Cache",
        destination: "Flood Ward 4 Boat Team",
        carrier: "Relief Truck RT-04",
        status: "In Transit",
        timestamp: iso(14),
      },
      {
        id: "MOV-102",
        direction: "INCOMING",
        itemName: "Trauma & First Aid Kits",
        quantity: 40,
        unit: "kits",
        origin: "National Red Cross Supply",
        destination: "Central Medical & Trauma Depot",
        carrier: "Medical Van MV-11",
        status: "Scheduled",
        timestamp: iso(5),
      },
      {
        id: "MOV-103",
        direction: "OUTGOING",
        itemName: "Clean Drinking Water Packs",
        quantity: 60,
        unit: "cases",
        origin: "North Valley Relief Hub",
        destination: "Sector 9 Shelter Camp",
        carrier: "Convoy C-02",
        status: "Delivered",
        timestamp: iso(75),
      },
    ],
    requests: [
      {
        id: "SRQ-201",
        emergencyType: "Medical emergency",
        location: "Old Bridge Shelter, Ward 2",
        itemId: "INV-01",
        itemName: "Trauma & First Aid Kits",
        requestedQty: 6,
        unit: "kits",
        priority: "CRITICAL",
        status: "PENDING",
        requestedAt: iso(6),
      },
      {
        id: "SRQ-202",
        emergencyType: "Flash flood",
        location: "Riverside Colony Evacuation Point",
        itemId: "INV-02",
        itemName: "Clean Drinking Water Packs",
        requestedQty: 40,
        unit: "cases",
        priority: "HIGH",
        status: "PENDING",
        requestedAt: iso(11),
      },
      {
        id: "SRQ-203",
        emergencyType: "Landslide",
        location: "Hilltop Clinic (Power Outage)",
        itemId: "INV-06",
        itemName: "Portable 5kVA Generators",
        requestedQty: 2,
        unit: "units",
        priority: "CRITICAL",
        status: "PENDING",
        requestedAt: iso(3),
      },
    ],
  };
}

export function loadDemoWarehouseState(): WarehouseDemoState {
  try {
    const raw = localStorage.getItem(DEMO_WAREHOUSE_KEY);
    if (raw) return JSON.parse(raw) as WarehouseDemoState;
  } catch {
    // fallback
  }
  const initial = createInitialWarehouseDemoState();
  saveDemoWarehouseState(initial);
  return initial;
}

export function saveDemoWarehouseState(state: WarehouseDemoState): void {
  try {
    localStorage.setItem(DEMO_WAREHOUSE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage errors
  }
}

export function resetDemoWarehouseState(): WarehouseDemoState {
  const fresh = createInitialWarehouseDemoState();
  saveDemoWarehouseState(fresh);
  return fresh;
}

export function getLowStockAlerts(state: WarehouseDemoState): WarehouseItem[] {
  return state.inventory.filter((item) => item.quantity <= item.minThreshold);
}

export function getStockStatus(item: WarehouseItem): "Adequate" | "Low" | "Critical" {
  if (item.quantity <= Math.ceil(item.minThreshold * 0.5)) return "Critical";
  if (item.quantity <= item.minThreshold) return "Low";
  return "Adequate";
}

export function dispatchDemoSupplyRequest(
  state: WarehouseDemoState,
  requestId: string
): WarehouseDemoState {
  const req = state.requests.find((r) => r.id === requestId);
  if (!req || req.status === "DISPATCHED") return state;

  const item = state.inventory.find((i) => i.id === req.itemId);
  if (!item) return state;

  const shippedQty = Math.min(item.quantity, req.requestedQty);
  if (shippedQty <= 0) {
    throw new Error(`Insufficient demo stock for ${item.name}. Restock first.`);
  }

  const hub = state.hubs.find((h) => h.id === item.hubId);
  const nowIso = new Date().toISOString();

  const next: WarehouseDemoState = {
    ...state,
    inventory: state.inventory.map((i) =>
      i.id === item.id
        ? { ...i, quantity: i.quantity - shippedQty, updatedAt: nowIso }
        : i
    ),
    requests: state.requests.map((r) =>
      r.id === requestId ? { ...r, status: "DISPATCHED" } : r
    ),
    movements: [
      {
        id: "MOV-" + Math.floor(200 + Math.random() * 799),
        direction: "OUTGOING",
        itemName: item.name,
        quantity: shippedQty,
        unit: item.unit,
        origin: hub?.name ?? "Relief Hub",
        destination: req.location,
        carrier: "Demo Dispatch Van",
        status: "In Transit",
        timestamp: nowIso,
      },
      ...state.movements,
    ],
  };

  saveDemoWarehouseState(next);
  return next;
}

export function restockDemoItem(
  state: WarehouseDemoState,
  itemId: string,
  addQty: number
): WarehouseDemoState {
  const qty = Math.max(1, Math.floor(addQty));
  const item = state.inventory.find((i) => i.id === itemId);
  if (!item) return state;

  const hub = state.hubs.find((h) => h.id === item.hubId);
  const nowIso = new Date().toISOString();

  const next: WarehouseDemoState = {
    ...state,
    inventory: state.inventory.map((i) =>
      i.id === itemId
        ? { ...i, quantity: i.quantity + qty, updatedAt: nowIso }
        : i
    ),
    movements: [
      {
        id: "MOV-" + Math.floor(200 + Math.random() * 799),
        direction: "INCOMING",
        itemName: item.name,
        quantity: qty,
        unit: item.unit,
        origin: "External Demo Supplier",
        destination: hub?.name ?? "Relief Hub",
        carrier: "Demo Restock Convoy",
        status: "Delivered",
        timestamp: nowIso,
      },
      ...state.movements,
    ],
  };

  saveDemoWarehouseState(next);
  return next;
}

export function markDemoMovementDelivered(
  state: WarehouseDemoState,
  movementId: string
): WarehouseDemoState {
  const next: WarehouseDemoState = {
    ...state,
    movements: state.movements.map((m) =>
      m.id === movementId ? { ...m, status: "Delivered" } : m
    ),
  };
  saveDemoWarehouseState(next);
  return next;
}
