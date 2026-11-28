-- RESQFLOW Smart SOS & Nearest Volunteer Dispatch Schema
-- Run in Supabase SQL Editor (Project -> SQL Editor -> New query -> Run)
-- Designed for Supabase Auth + PostgreSQL + Realtime + Row-Level Security + Atomic Locking RPCs

create extension if not exists pgcrypto;

-- 1. PROFILES (1:1 with auth.users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  name text not null,
  email text,
  role text not null default 'user' check (role in ('user', 'volunteer', 'admin')),
  phone text,
  verification_status text not null default 'verified' check (verification_status in ('verified', 'pending', 'suspended')),
  avatar_url text,
  created_at timestamptz not null default now()
);

-- 2. VOLUNTEERS
create table if not exists public.volunteers (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  skills text[] not null default '{}',
  equipment text[] not null default '{}',
  verified boolean not null default false,
  active boolean not null default true,
  suspended boolean not null default false,
  alerts_opted_in boolean not null default true,
  available boolean not null default false,
  busy boolean not null default false,
  latitude double precision,
  longitude double precision,
  accuracy double precision,
  location_updated_at timestamptz,
  max_active_incidents int not null default 1 check (max_active_incidents >= 1),
  current_active_incidents int not null default 0 check (current_active_incidents >= 0),
  reliability_score int not null default 95 check (reliability_score between 0 and 100),
  updated_at timestamptz not null default now()
);

-- 3. EMERGENCIES
create table if not exists public.emergencies (
  id text primary key,
  requester_id uuid not null references public.profiles(id) on delete restrict,
  requester_name text not null,
  requester_phone text,
  emergency_type text not null default 'General emergency',
  severity text not null default 'HIGH' check (severity in ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW')),
  description text not null default '',
  latitude double precision,
  longitude double precision,
  accuracy double precision,
  altitude double precision,
  location_text text not null default 'Current GPS location',
  location_status text not null default 'unavailable' check (location_status in ('gps_live', 'gps_approximate', 'gps_stale', 'manual', 'unavailable')),
  people_affected int not null default 1 check (people_affected >= 1),
  status text not null default 'SOS_CREATED' check (
    status in (
      'SOS_CREATED',
      'SEARCHING_FOR_VOLUNTEER',
      'VOLUNTEER_ALERTED',
      'ASSIGNED',
      'VOLUNTEER_EN_ROUTE',
      'VOLUNTEER_ARRIVED',
      'HELP_IN_PROGRESS',
      'RESOLVED',
      'CANCELLED',
      'UNABLE_TO_ASSIGN'
    )
  ),
  assigned_volunteer_id uuid references public.volunteers(user_id) on delete set null,
  assigned_volunteer_name text,
  search_radius_km double precision not null default 5,
  escalated boolean not null default false,
  requires_external_services boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  cancelled_at timestamptz
);

-- 4. DISPATCH OFFERS
create table if not exists public.dispatch_offers (
  id uuid primary key default gen_random_uuid(),
  emergency_id text not null references public.emergencies(id) on delete cascade,
  volunteer_id uuid not null references public.volunteers(user_id) on delete cascade,
  status text not null default 'PENDING' check (status in ('PENDING', 'ACCEPTED', 'DECLINED', 'EXPIRED', 'CANCELLED')),
  offered_at timestamptz not null default now(),
  expires_at timestamptz not null,
  responded_at timestamptz,
  distance_km double precision,
  search_radius_km double precision not null default 5,
  unique (emergency_id, volunteer_id, offered_at)
);

-- 5. EMERGENCY EVENTS (Immutable audit trail)
create table if not exists public.emergency_events (
  id uuid primary key default gen_random_uuid(),
  emergency_id text not null references public.emergencies(id) on delete cascade,
  actor_id text not null,
  actor_role text not null check (actor_role in ('user', 'volunteer', 'admin', 'system')),
  actor_name text,
  event_type text not null,
  previous_status text,
  new_status text,
  message text not null,
  created_at timestamptz not null default now()
);

-- 6. VOLUNTEER LOCATIONS (Dedicated live telemetry stream)
create table if not exists public.volunteer_locations (
  volunteer_id uuid primary key references public.volunteers(user_id) on delete cascade,
  latitude double precision not null,
  longitude double precision not null,
  accuracy double precision,
  updated_at timestamptz not null default now()
);

-- 7. NOTIFICATIONS
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id text not null,
  recipient_role text not null check (recipient_role in ('user', 'volunteer', 'admin', 'all')),
  emergency_id text references public.emergencies(id) on delete cascade,
  title text not null,
  body text not null,
  kind text not null default 'status',
  read boolean not null default false,
  created_at timestamptz not null default now()
);

-- INDEXES
create index if not exists idx_emergencies_status on public.emergencies(status, created_at desc);
create index if not exists idx_emergencies_requester on public.emergencies(requester_id, created_at desc);
create index if not exists idx_emergencies_volunteer on public.emergencies(assigned_volunteer_id) where assigned_volunteer_id is not null;
create index if not exists idx_volunteers_eligible on public.volunteers(verified, active, suspended, available, alerts_opted_in);
create index if not exists idx_dispatch_offers_vol_status on public.dispatch_offers(volunteer_id, status, expires_at);
create index if not exists idx_dispatch_offers_emergency on public.dispatch_offers(emergency_id, status);
create index if not exists idx_emergency_events_emergency on public.emergency_events(emergency_id, created_at asc);
create index if not exists idx_notifications_recipient on public.notifications(recipient_id, created_at desc);

-- HELPER SECURITY FUNCTIONS
create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

create or replace function public.is_verified_volunteer()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from public.volunteers v
    join public.profiles p on p.id = v.user_id
    where v.user_id = auth.uid()
      and p.role = 'volunteer'
      and v.verified = true
      and v.active = true
      and v.suspended = false
  );
$$;

-- Prevent non-admin users from self-promoting to admin or verified volunteer
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  requested_role text;
  safe_role text;
begin
  requested_role := coalesce(new.raw_user_meta_data->>'role', 'user');
  -- Never allow self-registration as admin
  if requested_role = 'volunteer' then
    safe_role := 'volunteer';
  else
    safe_role := 'user';
  end if;

  insert into public.profiles (id, name, email, role, phone, verification_status)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'name', split_part(coalesce(new.email, 'User'), '@', 1)),
    new.email,
    safe_role,
    new.raw_user_meta_data->>'phone',
    case when safe_role = 'volunteer' then 'pending' else 'verified' end
  )
  on conflict (id) do nothing;

  if safe_role = 'volunteer' then
    insert into public.volunteers (user_id, verified, active, available)
    values (new.id, false, true, false)
    on conflict (user_id) do nothing;
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ATOMIC SERVER-SIDE SOS CREATION WITH RATE-LIMIT GUARD
create or replace function public.create_sos_emergency(
  p_id text,
  p_emergency_type text default 'General emergency',
  p_severity text default 'HIGH',
  p_description text default '',
  p_latitude double precision default null,
  p_longitude double precision default null,
  p_accuracy double precision default null,
  p_altitude double precision default null,
  p_location_text text default 'Current GPS location',
  p_location_status text default 'unavailable',
  p_people_affected int default 1
)
returns public.emergencies
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_recent_count int;
  v_row public.emergencies;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_profile from public.profiles where id = v_uid;
  if not found then
    raise exception 'Profile not found';
  end if;

  -- Spam / duplicate SOS guard: max 1 active SOS created per 20 seconds per user
  select count(*) into v_recent_count
  from public.emergencies
  where requester_id = v_uid
    and status not in ('RESOLVED', 'CANCELLED')
    and created_at > now() - interval '20 seconds';

  if v_recent_count > 0 then
    raise exception 'An SOS was just created. Please wait before sending another.';
  end if;

  insert into public.emergencies (
    id, requester_id, requester_name, requester_phone,
    emergency_type, severity, description,
    latitude, longitude, accuracy, altitude, location_text, location_status,
    people_affected, status
  )
  values (
    p_id, v_uid, v_profile.name, v_profile.phone,
    p_emergency_type, p_severity, coalesce(p_description, ''),
    p_latitude, p_longitude, p_accuracy, p_altitude,
    coalesce(nullif(trim(p_location_text), ''), 'Location pending'),
    p_location_status, greatest(1, p_people_affected), 'SEARCHING_FOR_VOLUNTEER'
  )
  returning * into v_row;

  insert into public.emergency_events (
    emergency_id, actor_id, actor_role, actor_name, event_type, previous_status, new_status, message
  ) values (
    p_id, v_uid::text, 'user', v_profile.name, 'SOS_CREATED', null, 'SEARCHING_FOR_VOLUNTEER',
    'SOS emergency activated. Searching for nearest verified volunteer.'
  );

  return v_row;
end;
$$;

-- ATOMIC ASSIGNMENT LOCKING RPC: Prevents concurrent volunteers from claiming the same SOS
create or replace function public.accept_dispatch_offer(p_offer_id uuid)
returns public.emergencies
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_offer public.dispatch_offers;
  v_em public.emergencies;
  v_vol public.volunteers;
  v_prof public.profiles;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;

  select * into v_vol from public.volunteers where user_id = v_uid for update;
  select * into v_prof from public.profiles where id = v_uid;

  if not found or not v_vol.verified or not v_vol.active or v_vol.suspended then
    raise exception 'Only verified active volunteers may accept assignments';
  end if;

  if v_vol.current_active_incidents >= v_vol.max_active_incidents then
    raise exception 'Volunteer already at maximum active incidents';
  end if;

  select * into v_offer from public.dispatch_offers where id = p_offer_id for update;
  if not found or v_offer.volunteer_id <> v_uid then
    raise exception 'Dispatch offer not found';
  end if;

  if v_offer.status <> 'PENDING' then
    raise exception 'Offer is no longer pending (status: %)', v_offer.status;
  end if;

  if v_offer.expires_at < now() then
    update public.dispatch_offers set status = 'EXPIRED', responded_at = now() where id = p_offer_id;
    raise exception 'Dispatch offer has expired';
  end if;

  -- Row-level lock on emergency prevents race condition
  select * into v_em from public.emergencies where id = v_offer.emergency_id for update;
  if not found then
    raise exception 'Emergency not found';
  end if;

  if v_em.assigned_volunteer_id is not null or v_em.status in ('ASSIGNED', 'VOLUNTEER_EN_ROUTE', 'VOLUNTEER_ARRIVED', 'HELP_IN_PROGRESS', 'RESOLVED', 'CANCELLED') then
    update public.dispatch_offers set status = 'CANCELLED', responded_at = now() where id = p_offer_id;
    raise exception 'Emergency already assigned or closed';
  end if;

  update public.dispatch_offers
  set status = 'ACCEPTED', responded_at = now()
  where id = p_offer_id;

  -- Cancel other pending offers for this emergency
  update public.dispatch_offers
  set status = 'CANCELLED', responded_at = now()
  where emergency_id = v_em.id and id <> p_offer_id and status = 'PENDING';

  update public.volunteers
  set current_active_incidents = current_active_incidents + 1,
      busy = (current_active_incidents + 1 >= max_active_incidents),
      updated_at = now()
  where user_id = v_uid;

  update public.emergencies
  set status = 'ASSIGNED',
      assigned_volunteer_id = v_uid,
      assigned_volunteer_name = v_prof.name,
      updated_at = now()
  where id = v_em.id
  returning * into v_em;

  insert into public.emergency_events (
    emergency_id, actor_id, actor_role, actor_name, event_type, previous_status, new_status, message
  ) values (
    v_em.id, v_uid::text, 'volunteer', v_prof.name, 'ASSIGNED', 'VOLUNTEER_ALERTED', 'ASSIGNED',
    format('Volunteer %s accepted the dispatch offer.', v_prof.name)
  );

  insert into public.notifications (recipient_id, recipient_role, emergency_id, title, body, kind)
  values (
    v_em.requester_id::text, 'user', v_em.id,
    'Volunteer Assigned',
    format('%s has accepted your SOS and is preparing to respond.', v_prof.name),
    'assigned'
  );

  return v_em;
end;
$$;

-- CONTROLLED STATE TRANSITION RPC
create or replace function public.transition_emergency_status(
  p_emergency_id text,
  p_new_status text,
  p_message text default ''
)
returns public.emergencies
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_prof public.profiles;
  v_em public.emergencies;
  v_prev text;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  select * into v_prof from public.profiles where id = v_uid;
  select * into v_em from public.emergencies where id = p_emergency_id for update;
  if not found then raise exception 'Emergency not found'; end if;

  v_prev := v_em.status;

  -- Authorization checks
  if v_prof.role = 'user' then
    if v_em.requester_id <> v_uid or p_new_status <> 'CANCELLED' then
      raise exception 'Users can only cancel their own active SOS';
    end if;
  elsif v_prof.role = 'volunteer' then
    if v_em.assigned_volunteer_id <> v_uid then
      raise exception 'Only the assigned volunteer can update this emergency';
    end if;
    if p_new_status not in ('VOLUNTEER_EN_ROUTE', 'VOLUNTEER_ARRIVED', 'HELP_IN_PROGRESS', 'RESOLVED', 'SEARCHING_FOR_VOLUNTEER') then
      raise exception 'Invalid volunteer status transition';
    end if;
  elsif v_prof.role <> 'admin' then
    raise exception 'Unauthorized';
  end if;

  -- Release volunteer workload when resolved/cancelled/re-queued
  if v_em.assigned_volunteer_id is not null and p_new_status in ('RESOLVED', 'CANCELLED', 'SEARCHING_FOR_VOLUNTEER') then
    update public.volunteers
    set current_active_incidents = greatest(0, current_active_incidents - 1),
        busy = (greatest(0, current_active_incidents - 1) >= max_active_incidents),
        updated_at = now()
    where user_id = v_em.assigned_volunteer_id;
  end if;

  update public.emergencies
  set status = p_new_status,
      assigned_volunteer_id = case when p_new_status = 'SEARCHING_FOR_VOLUNTEER' then null else assigned_volunteer_id end,
      assigned_volunteer_name = case when p_new_status = 'SEARCHING_FOR_VOLUNTEER' then null else assigned_volunteer_name end,
      resolved_at = case when p_new_status = 'RESOLVED' then now() else resolved_at end,
      cancelled_at = case when p_new_status = 'CANCELLED' then now() else cancelled_at end,
      updated_at = now()
  where id = p_emergency_id
  returning * into v_em;

  insert into public.emergency_events (
    emergency_id, actor_id, actor_role, actor_name, event_type, previous_status, new_status, message
  ) values (
    p_emergency_id, v_uid::text, v_prof.role, v_prof.name, p_new_status, v_prev, p_new_status,
    coalesce(nullif(trim(p_message), ''), format('Status updated to %s by %s', p_new_status, v_prof.name))
  );

  return v_em;
end;
$$;

-- ROW LEVEL SECURITY
alter table public.profiles enable row level security;
alter table public.volunteers enable row level security;
alter table public.emergencies enable row level security;
alter table public.dispatch_offers enable row level security;
alter table public.emergency_events enable row level security;
alter table public.volunteer_locations enable row level security;
alter table public.notifications enable row level security;

-- Profiles RLS
drop policy if exists "profiles_select_self_or_admin" on public.profiles;
create policy "profiles_select_self_or_admin" on public.profiles
  for select using (
    id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.emergencies e
      where e.requester_id = auth.uid() and e.assigned_volunteer_id = profiles.id
    )
    or exists (
      select 1 from public.emergencies e
      where e.assigned_volunteer_id = auth.uid() and e.requester_id = profiles.id
    )
  );

drop policy if exists "profiles_update_self_safe" on public.profiles;
create policy "profiles_update_self_safe" on public.profiles
  for update using (id = auth.uid() or public.is_admin())
  with check (
    public.is_admin()
    or (id = auth.uid() and role = public.current_user_role())
  );

-- Volunteers RLS
drop policy if exists "volunteers_select" on public.volunteers;
create policy "volunteers_select" on public.volunteers
  for select using (
    user_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.emergencies e
      where e.requester_id = auth.uid() and e.assigned_volunteer_id = volunteers.user_id
    )
  );

drop policy if exists "volunteers_update_self_or_admin" on public.volunteers;
create policy "volunteers_update_self_or_admin" on public.volunteers
  for update using (user_id = auth.uid() or public.is_admin())
  with check (
    public.is_admin()
    or (user_id = auth.uid() and verified = (select v.verified from public.volunteers v where v.user_id = auth.uid()))
  );

-- Emergencies RLS
drop policy if exists "emergencies_select" on public.emergencies;
create policy "emergencies_select" on public.emergencies
  for select using (
    requester_id = auth.uid()
    or assigned_volunteer_id = auth.uid()
    or public.is_admin()
    or (
      public.is_verified_volunteer()
      and exists (
        select 1 from public.dispatch_offers o
        where o.emergency_id = emergencies.id and o.volunteer_id = auth.uid() and o.status = 'PENDING'
      )
    )
  );

drop policy if exists "emergencies_insert_user" on public.emergencies;
create policy "emergencies_insert_user" on public.emergencies
  for insert with check (requester_id = auth.uid());

drop policy if exists "emergencies_admin_update" on public.emergencies;
create policy "emergencies_admin_update" on public.emergencies
  for update using (public.is_admin());

-- Dispatch offers RLS
drop policy if exists "offers_select" on public.dispatch_offers;
create policy "offers_select" on public.dispatch_offers
  for select using (
    volunteer_id = auth.uid()
    or public.is_admin()
    or exists (select 1 from public.emergencies e where e.id = emergency_id and e.requester_id = auth.uid())
  );

drop policy if exists "offers_insert_admin" on public.dispatch_offers;
create policy "offers_insert_admin" on public.dispatch_offers
  for insert with check (public.is_admin() or exists (select 1 from public.emergencies e where e.id = emergency_id and e.requester_id = auth.uid()));

drop policy if exists "offers_update_volunteer_or_admin" on public.dispatch_offers;
create policy "offers_update_volunteer_or_admin" on public.dispatch_offers
  for update using (volunteer_id = auth.uid() or public.is_admin());

-- Events RLS
drop policy if exists "events_select" on public.emergency_events;
create policy "events_select" on public.emergency_events
  for select using (
    public.is_admin()
    or exists (
      select 1 from public.emergencies e
      where e.id = emergency_id and (e.requester_id = auth.uid() or e.assigned_volunteer_id = auth.uid())
    )
  );

drop policy if exists "events_insert_auth" on public.emergency_events;
create policy "events_insert_auth" on public.emergency_events
  for insert with check (auth.uid() is not null);

-- Volunteer locations RLS
drop policy if exists "vol_loc_select" on public.volunteer_locations;
create policy "vol_loc_select" on public.volunteer_locations
  for select using (
    volunteer_id = auth.uid()
    or public.is_admin()
    or exists (
      select 1 from public.emergencies e
      where e.requester_id = auth.uid()
        and e.assigned_volunteer_id = volunteer_locations.volunteer_id
        and e.status in ('ASSIGNED', 'VOLUNTEER_EN_ROUTE', 'VOLUNTEER_ARRIVED', 'HELP_IN_PROGRESS')
    )
  );

drop policy if exists "vol_loc_upsert_self" on public.volunteer_locations;
create policy "vol_loc_upsert_self" on public.volunteer_locations
  for all using (volunteer_id = auth.uid() or public.is_admin())
  with check (volunteer_id = auth.uid() or public.is_admin());

-- Notifications RLS
drop policy if exists "notifications_select" on public.notifications;
create policy "notifications_select" on public.notifications
  for select using (recipient_id = auth.uid()::text or (recipient_role = 'admin' and public.is_admin()));

drop policy if exists "notifications_update_self" on public.notifications;
create policy "notifications_update_self" on public.notifications
  for update using (recipient_id = auth.uid()::text or (recipient_role = 'admin' and public.is_admin()));

drop policy if exists "notifications_insert_auth" on public.notifications;
create policy "notifications_insert_auth" on public.notifications
  for insert with check (auth.uid() is not null);

-- REALTIME PUBLICATION
do $$
begin
  alter publication supabase_realtime add table public.emergencies;
  alter publication supabase_realtime add table public.dispatch_offers;
  alter publication supabase_realtime add table public.emergency_events;
  alter publication supabase_realtime add table public.volunteer_locations;
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object then null;
end $$;
