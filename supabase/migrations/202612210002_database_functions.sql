-- Project 07: Service Request & Support Ticket Portal
-- Migration 2: ticket reference counter + generation, profile creation on auth signup,
-- and a reusable updated_at trigger. No RLS policies here (added in a later migration).

-- ---------------------------------------------------------------------------
-- Dedicated counter table: one row per calendar year, resets annually.
-- ---------------------------------------------------------------------------
create table public.ticket_reference_counters (
  year int primary key,
  last_value bigint not null default 0
);

-- Internal table: deny all API access (no policies). The SECURITY DEFINER
-- generator runs as the owner and bypasses RLS, so it can still write.
alter table public.ticket_reference_counters enable row level security;
revoke all on public.ticket_reference_counters from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Atomic reference generation.
-- The calendar year is derived internally (never caller-controlled). The
-- INSERT ... ON CONFLICT DO UPDATE takes a row lock on the counter row, so
-- concurrent inserts serialize and cannot produce duplicate references.
-- Returns SR-YYYY-000001 (6-digit zero-padded). lpad pads to at least 6
-- characters and never truncates longer values, so references that exceed
-- six digits remain intact and unique (no silent truncation).
-- ---------------------------------------------------------------------------
create or replace function public.next_ticket_reference()
returns text
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_year int;
  v_next bigint;
begin
  v_year := extract(year from now())::int;

  insert into public.ticket_reference_counters (year, last_value)
  values (v_year, 1)
  on conflict (year)
  do update set last_value = public.ticket_reference_counters.last_value + 1
  returning last_value into v_next;

  return 'SR-' || v_year || '-' || lpad(v_next::text, 6, '0');
end;
$$;

-- Internal-only: revoke from all roles (including authenticated/service_role)
-- so clients and API roles cannot consume reference numbers directly. The
-- SECURITY DEFINER ticket INSERT trigger invokes it on the definer's behalf.
revoke execute on function public.next_ticket_reference() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- BEFORE INSERT trigger on tickets: force a server-generated reference.
-- SECURITY DEFINER so the trigger can call the internal (now restricted)
-- generator even though end users lack EXECUTE on it. Fixed search_path.
-- ---------------------------------------------------------------------------
create or replace function public.set_ticket_reference()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  new.reference := public.next_ticket_reference();
  return new;
end;
$$;

revoke execute on function public.set_ticket_reference() from public, anon, authenticated;

create trigger tickets_set_reference_before_insert
before insert on public.tickets
for each row execute function public.set_ticket_reference();

-- ---------------------------------------------------------------------------
-- Profile creation on auth user signup.
-- Role is always forced to 'customer'; any role in raw_user_meta_data is ignored.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    nullif(new.raw_user_meta_data ->> 'full_name', ''),
    'customer'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Reusable updated_at trigger function.
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function public.set_updated_at() from public, anon, authenticated;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

drop trigger if exists tickets_set_updated_at on public.tickets;
create trigger tickets_set_updated_at
before update on public.tickets
for each row execute function public.set_updated_at();
