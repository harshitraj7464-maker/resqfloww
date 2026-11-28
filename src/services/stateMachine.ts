import { EmergencyStatus, Role, SosButtonState } from "../types/sos";

export const TERMINAL_STATUSES: ReadonlySet<EmergencyStatus> = new Set([
  "RESOLVED",
  "CANCELLED",
]);

export const ACTIVE_STATUSES: ReadonlySet<EmergencyStatus> = new Set([
  "SOS_CREATED",
  "SEARCHING_FOR_VOLUNTEER",
  "VOLUNTEER_ALERTED",
  "ASSIGNED",
  "VOLUNTEER_EN_ROUTE",
  "VOLUNTEER_ARRIVED",
  "HELP_IN_PROGRESS",
  "UNABLE_TO_ASSIGN",
]);

export const ALLOWED_TRANSITIONS: Record<EmergencyStatus, readonly EmergencyStatus[]> = {
  SOS_CREATED: ["SEARCHING_FOR_VOLUNTEER", "ASSIGNED", "CANCELLED"],
  SEARCHING_FOR_VOLUNTEER: [
    "VOLUNTEER_ALERTED",
    "ASSIGNED",
    "UNABLE_TO_ASSIGN",
    "CANCELLED",
    "RESOLVED",
  ],
  VOLUNTEER_ALERTED: [
    "ASSIGNED",
    "SEARCHING_FOR_VOLUNTEER", // volunteer declined or timed out -> return to dispatch
    "UNABLE_TO_ASSIGN",
    "CANCELLED",
  ],
  ASSIGNED: [
    "VOLUNTEER_EN_ROUTE",
    "VOLUNTEER_ARRIVED",
    "SEARCHING_FOR_VOLUNTEER", // volunteer cancelled or admin reassigned
    "CANCELLED",
    "RESOLVED",
  ],
  VOLUNTEER_EN_ROUTE: [
    "VOLUNTEER_ARRIVED",
    "SEARCHING_FOR_VOLUNTEER", // volunteer dropped / reassigned
    "CANCELLED",
    "RESOLVED",
  ],
  VOLUNTEER_ARRIVED: [
    "HELP_IN_PROGRESS",
    "RESOLVED",
    "SEARCHING_FOR_VOLUNTEER",
    "CANCELLED",
  ],
  HELP_IN_PROGRESS: [
    "RESOLVED",
    "SEARCHING_FOR_VOLUNTEER",
    "CANCELLED",
  ],
  UNABLE_TO_ASSIGN: [
    "SEARCHING_FOR_VOLUNTEER", // retry or radius expanded
    "ASSIGNED", // admin manually assigns
    "RESOLVED",
    "CANCELLED",
  ],
  RESOLVED: [],
  CANCELLED: [],
};

export function canTransitionStatus(
  from: EmergencyStatus,
  to: EmergencyStatus
): boolean {
  if (from === to) return false;
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function canActorTransition(
  actorRole: Role | "system",
  from: EmergencyStatus,
  to: EmergencyStatus
): { allowed: boolean; reason?: string } {
  if (!canTransitionStatus(from, to)) {
    return {
      allowed: false,
      reason: `Invalid emergency state transition from ${from} to ${to}.`,
    };
  }

  if (actorRole === "system" || actorRole === "admin") {
    return { allowed: true };
  }

  if (actorRole === "user") {
    if (to === "CANCELLED" && !TERMINAL_STATUSES.has(from)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: "Users may only cancel their own active emergency.",
    };
  }

  if (actorRole === "volunteer") {
    const volunteerAllowed: readonly EmergencyStatus[] = [
      "ASSIGNED",
      "VOLUNTEER_EN_ROUTE",
      "VOLUNTEER_ARRIVED",
      "HELP_IN_PROGRESS",
      "RESOLVED",
      "SEARCHING_FOR_VOLUNTEER", // releasing an accepted assignment back to dispatch
    ];
    if (volunteerAllowed.includes(to)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `Volunteers cannot transition an emergency to ${to}.`,
    };
  }

  return { allowed: false, reason: "Unauthorized role for status change." };
}

export function mapEmergencyStatusToUiState(
  status: EmergencyStatus | null | undefined,
  hasPendingOffer = false
): SosButtonState {
  if (!status) return "READY";
  switch (status) {
    case "SOS_CREATED":
      return "SOS_ACTIVATED";
    case "SEARCHING_FOR_VOLUNTEER":
      return hasPendingOffer ? "VOLUNTEER_FOUND" : "SEARCHING_FOR_VOLUNTEER";
    case "VOLUNTEER_ALERTED":
      return "VOLUNTEER_FOUND";
    case "ASSIGNED":
      return "VOLUNTEER_ACCEPTED";
    case "VOLUNTEER_EN_ROUTE":
      return "VOLUNTEER_EN_ROUTE";
    case "VOLUNTEER_ARRIVED":
    case "HELP_IN_PROGRESS":
      return "HELP_ARRIVED";
    case "RESOLVED":
      return "RESOLVED";
    case "CANCELLED":
      return "CANCELLED";
    case "UNABLE_TO_ASSIGN":
      return "SEARCHING_FOR_VOLUNTEER";
    default:
      return "READY";
  }
}

export function statusLabel(status: EmergencyStatus): string {
  switch (status) {
    case "SOS_CREATED":
      return "SOS Activated";
    case "SEARCHING_FOR_VOLUNTEER":
      return "Searching for Volunteer";
    case "VOLUNTEER_ALERTED":
      return "Volunteer Alerted";
    case "ASSIGNED":
      return "Volunteer Assigned";
    case "VOLUNTEER_EN_ROUTE":
      return "Volunteer En Route";
    case "VOLUNTEER_ARRIVED":
      return "Volunteer Arrived";
    case "HELP_IN_PROGRESS":
      return "Help in Progress";
    case "RESOLVED":
      return "Resolved";
    case "CANCELLED":
      return "Cancelled";
    case "UNABLE_TO_ASSIGN":
      return "Escalated to Dispatch Center";
  }
}
