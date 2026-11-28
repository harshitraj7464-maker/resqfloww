-- Migration 002: Server-side SOS Dispatch Helper RPCs & Volunteer Privacy Projection
-- Run after supabase/schema.sql

-- Returns redacted emergency preview for pending dispatch offers (hides requester_phone until ACCEPTED)
create or replace function public.get_volunteer_pending_offers()
returns table (
  offer_id uuid,
  emergency_id text,
  emergency_type text,
  severity text,
  people_affected int,
  description text,
  latitude double precision,
  longitude double precision,
  location_text text,
  distance_km double precision,
  offered_at timestamptz,
  expires_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select
    o.id as offer_id,
    e.id as emergency_id,
    e.emergency_type,
    e.severity,
    e.people_affected,
    e.description,
    e.latitude,
    e.longitude,
    e.location_text,
    o.distance_km,
    o.offered_at,
    o.expires_at
  from public.dispatch_offers o
  join public.emergencies e on e.id = o.emergency_id
  where o.volunteer_id = auth.uid()
    and o.status = 'PENDING'
    and o.expires_at > now()
    and public.is_verified_volunteer();
$$;

-- Securely decline or expire an offer and re-open emergency for next volunteer
create or replace function public.decline_dispatch_offer(p_offer_id uuid, p_reason text default 'DECLINED')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_offer public.dispatch_offers;
  v_next_status text;
begin
  select * into v_offer from public.dispatch_offers where id = p_offer_id for update;
  if not found then return; end if;
  if v_offer.volunteer_id <> v_uid and not public.is_admin() then
    raise exception 'Unauthorized';
  end if;
  if v_offer.status <> 'PENDING' then return; end if;

  v_next_status := case when p_reason = 'EXPIRED' then 'EXPIRED' else 'DECLINED' end;
  update public.dispatch_offers set status = v_next_status, responded_at = now() where id = p_offer_id;

  update public.emergencies
  set status = 'SEARCHING_FOR_VOLUNTEER', updated_at = now()
  where id = v_offer.emergency_id and status = 'VOLUNTEER_ALERTED' and assigned_volunteer_id is null;

  insert into public.emergency_events (
    emergency_id, actor_id, actor_role, event_type, previous_status, new_status, message
  ) values (
    v_offer.emergency_id, coalesce(v_uid::text, 'system'),
    case when p_reason = 'EXPIRED' then 'system' else 'volunteer' end,
    case when p_reason = 'EXPIRED' then 'OFFER_EXPIRED' else 'OFFER_DECLINED' end,
    'VOLUNTEER_ALERTED', 'SEARCHING_FOR_VOLUNTEER',
    case when p_reason = 'EXPIRED' then 'Offer timed out. Searching for next volunteer.' else 'Volunteer declined. Searching for next volunteer.' end
  );
end;
$$;
