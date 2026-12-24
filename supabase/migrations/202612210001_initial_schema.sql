-- Project 07: Service Request & Support Ticket Portal
-- Initial schema (tables only). RLS enabled on all tables; policies added in later migrations.

-- 1. profiles
-- Extends auth.users. id mirrors the auth user id. Role defaults to customer.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  email text,
  role text not null default 'customer'
    check (role in ('customer', 'staff', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. teams
create table public.teams (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  created_at timestamptz not null default now()
);

-- 3. team_members
create table public.team_members (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (team_id, user_id)
);

-- 4. categories
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (name)
);

-- 5. tickets
create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  reference text not null unique,
  customer_id uuid not null references public.profiles (id) on delete restrict,
  category_id uuid not null references public.categories (id) on delete restrict,
  subject text not null,
  description text not null,
  priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high', 'urgent')),
  status text not null default 'new'
    check (status in (
      'new',
      'open',
      'in_progress',
      'waiting_for_customer',
      'waiting_for_staff',
      'resolved',
      'closed'
    )),
  assigned_to uuid references public.profiles (id) on delete set null,
  team_id uuid references public.teams (id) on delete set null,
  due_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Indexes for common queries (customer-owned tickets, staff queues, lookups)
create index tickets_customer_id_idx on public.tickets (customer_id);
create index tickets_assigned_to_idx on public.tickets (assigned_to);
create index tickets_team_id_idx on public.tickets (team_id);
create index tickets_category_id_idx on public.tickets (category_id);
create index tickets_status_idx on public.tickets (status);
create index tickets_priority_idx on public.tickets (priority);
create index tickets_created_at_idx on public.tickets (created_at);

-- Enable RLS on all tables (no policies yet: deny-by-default until added)
alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.categories enable row level security;
alter table public.tickets enable row level security;
