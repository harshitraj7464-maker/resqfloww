export type Role = "user" | "volunteer" | "admin";

export type EmergencyStatus =
  | "SOS_CREATED"
  | "SEARCHING_FOR_VOLUNTEER"
  | "VOLUNTEER_ALERTED"
  | "ASSIGNED"
  | "VOLUNTEER_EN_ROUTE"
  | "VOLUNTEER_ARRIVED"
  | "HELP_IN_PROGRESS"
  | "RESOLVED"
  | "CANCELLED"
  | "UNABLE_TO_ASSIGN";

export type SosButtonState =
  | "READY"
  | "PRESS_AND_HOLD"
  | "COUNTDOWN"
  | "SOS_ACTIVATED"
  | "SEARCHING_FOR_VOLUNTEER"
  | "VOLUNTEER_FOUND"
  | "VOLUNTEER_ACCEPTED"
  | "VOLUNTEER_EN_ROUTE"
  | "HELP_ARRIVED"
  | "RESOLVED"
  | "CANCELLED"
  | "FAILED_RETRY";

export type EmergencySeverity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

export type EmergencyType =
  | "Medical emergency"
  | "Flood"
  | "Flash flood"
  | "Landslide"
  | "Road collapse"
  | "Fire / Rescue"
  | "Food / water needed"
  | "General emergency";

export type OfferStatus = "PENDING" | "ACCEPTED" | "DECLINED" | "EXPIRED" | "CANCELLED";

export type LocationStatus = "gps_live" | "gps_approximate" | "gps_stale" | "manual" | "unavailable";

export type VolunteerAvailabilityStatus = "Available" | "Busy" | "Offline";

export interface GpsSnapshot {
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  altitude: number | null;
  timestamp: number | null;
  status: LocationStatus;
  error?: string;
}

export interface Profile {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone?: string;
  verification_status: "verified" | "pending" | "suspended";
  avatar_url?: string;
  created_at: string;
}

export interface VolunteerProfile {
  user_id: string;
  name: string;
  email?: string;
  phone?: string;
  avatar_url?: string;
  skills: string[];
  equipment: string[];
  verified: boolean;
  active: boolean;
  suspended: boolean;
  alerts_opted_in: boolean;
  available: boolean;
  busy: boolean;
  latitude: number | null;
  longitude: number | null;
  accuracy?: number | null;
  location_updated_at: string | null;
  max_active_incidents: number;
  current_active_incidents: number;
  reliability_score: number; // 0..100
}

export interface EmergencyRecord {
  id: string;
  requester_id: string;
  requester_name: string;
  requester_phone?: string;
  emergency_type: string;
  severity: EmergencySeverity;
  description: string;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  altitude: number | null;
  location_text: string;
  location_status: LocationStatus;
  people_affected: number;
  status: EmergencyStatus;
  assigned_volunteer_id: string | null;
  assigned_volunteer_name?: string | null;
  assigned_volunteer_phone?: string | null;
  assigned_volunteer_verified?: boolean;
  assigned_volunteer_lat?: number | null;
  assigned_volunteer_lng?: number | null;
  assigned_distance_km?: number | null;
  search_radius_km: number;
  escalated: boolean;
  requires_external_services: boolean;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  cancelled_at: string | null;
}

export interface DispatchOffer {
  id: string;
  emergency_id: string;
  volunteer_id: string;
  volunteer_name?: string;
  status: OfferStatus;
  offered_at: string;
  expires_at: string;
  responded_at: string | null;
  distance_km: number | null;
  search_radius_km?: number;
}

export interface EmergencyEvent {
  id: string;
  emergency_id: string;
  actor_id: string;
  actor_role: Role | "system";
  actor_name?: string;
  event_type: string;
  previous_status: EmergencyStatus | null;
  new_status: EmergencyStatus | null;
  message: string;
  created_at: string;
}

export interface VolunteerLocationRecord {
  volunteer_id: string;
  latitude: number;
  longitude: number;
  accuracy: number | null;
  updated_at: string;
}

export interface AppNotification {
  id: string;
  recipient_id: string;
  recipient_role: Role | "all";
  emergency_id?: string;
  title: string;
  body: string;
  kind: "sos" | "offer" | "assigned" | "declined" | "status" | "escalation" | "warning";
  read: boolean;
  created_at: string;
}
