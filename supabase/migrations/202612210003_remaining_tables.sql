-- Project 07: Service Request & Support Ticket Portal
-- Migration 3: remaining domain tables, ticket SLA due-date columns, indexes,
-- RLS enablement (no policies), and updated_at triggers for the rule tables.
-- Builds on migrations 1 (tables) and 2 (functions/triggers).
-- No RLS policies, no storage, no seed data in this migration.

-- ---------------------------------------------------------------------------
-- 1. ticket_replies
-- ---------------------------------------------------------------------------
create table public.ticket_replies (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  -- Nullable so a reply survives deletion of its author; the reply text and
  -- ticket linkage remain intact.
  author_id uuid references public.profiles (id) on delete set null,
  message text not null,
  is_internal_note boolean not null default false,
  created_at timestamptz not null default now(),
  -- Unique target for the composite (reply_id, ticket_id) foreign key in
  -- ticket_attachments, which guarantees an attachment's reply belongs to
  -- the same ticket. Redundant with the PK on id, but required as an FK target.
  unique (id, ticket_id)
);

-- ---------------------------------------------------------------------------
-- 2. ticket_attachments
-- ---------------------------------------------------------------------------
create table public.ticket_attachments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets (id) on delete cascade,
  -- Nullable: attachments made on the ticket itself (no reply) and replies
  -- can be removed without deleting the attachment record. reply_id alone is
  -- not a foreign key; the composite constraint below binds it to the same
  -- ticket and nulls only reply_id when that reply is deleted.
  reply_id uuid,
  -- Nullable: keep the attachment record if the uploader is deleted.
  uploaded_by uuid references public.profiles (id) on delete set null,
  file_name text not null,
  storage_path text not null unique,
  mime_type text not null,
  file_size integer not null check (file_size >= 0),
  created_at timestamptz not null default now(),
  -- Composite FK: an attachment may only reference a reply that belongs to the
  -- same ticket. When the referenced reply is deleted, only reply_id is set to
  -- NULL (ticket_id is preserved and remains NOT NULL).
  constraint ticket_attachments_reply_same_ticket_fk
    foreign key (reply_id, ticket_id)
    references public.ticket_replies (id, ticket_id)
    on delete set null (reply_id)
);

-- ---------------------------------------------------------------------------
-- 3. ticket_history (audit log)
-- ticket_id uses ON DELETE RESTRICT so a ticket cannot be deleted while
-- audit history exists, preventing accidental loss of required history.
-- actor_id is nullable and set to NULL on profile delete so the history row
-- is preserved even when the acting user is removed.
-- ---------------------------------------------------------------------------
create table public.ticket_history (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references public.tickets (id) on delete restrict,
  actor_id uuid references public.profiles (id) on delete set null,
  action text not null,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 4. notifications
-- Per-user notifications. Cascade when the user is removed; detach from the
-- ticket when the ticket is deleted so the notification itself is retained.
-- ---------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  ticket_id uuid references public.tickets (id) on delete set null,
  title text not null,
  message text not null,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 5. sla_rules
-- The UNIQUE constraint on priority permits exactly ONE row per priority,
-- regardless of is_active. It does not allow multiple historical/inactive
-- rules for the same priority, so a single row per priority must be updated
-- rather than inserting additional (e.g. inactive) versions.
-- ---------------------------------------------------------------------------
create table public.sla_rules (
  id uuid primary key default gen_random_uuid(),
  priority text not null unique
    check (priority in ('low', 'normal', 'high', 'urgent')),
  first_response_minutes integer not null check (first_response_minutes > 0),
  resolution_minutes integer not null check (resolution_minutes > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 6. escalation_rules
-- priority is nullable per spec; escalation target team is nullable.
-- Escalation lead time must be positive.
-- ---------------------------------------------------------------------------
create table public.escalation_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  priority text check (priority in ('low', 'normal', 'high', 'urgent')),
  minutes_before_escalation integer not null check (minutes_before_escalation > 0),
  escalate_to_team_id uuid references public.teams (id) on delete set null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Ticket SLA due-date columns (additive; existing due_at is preserved).
-- ---------------------------------------------------------------------------
alter table public.tickets
  add column if not exists first_response_due_at timestamptz,
  add column if not exists resolution_due_at timestamptz;

-- ---------------------------------------------------------------------------
-- Indexes for common lookups.
-- ---------------------------------------------------------------------------
create index ticket_replies_ticket_id_idx on public.ticket_replies (ticket_id);
create index ticket_replies_author_id_idx on public.ticket_replies (author_id);

create index ticket_attachments_ticket_id_idx on public.ticket_attachments (ticket_id);
create index ticket_attachments_uploaded_by_idx on public.ticket_attachments (uploaded_by);
create index ticket_attachments_reply_id_idx on public.ticket_attachments (reply_id);

create index ticket_history_ticket_id_idx on public.ticket_history (ticket_id);
create index ticket_history_actor_id_idx on public.ticket_history (actor_id);

create index notifications_user_id_idx on public.notifications (user_id);
create index notifications_ticket_id_idx on public.notifications (ticket_id);
create index notifications_is_read_idx on public.notifications (is_read);

create index escalation_rules_priority_idx on public.escalation_rules (priority);
create index escalation_rules_escalate_to_team_id_idx on public.escalation_rules (escalate_to_team_id);

-- ---------------------------------------------------------------------------
-- Enable RLS on all new tables (no policies: deny-by-default until added).
-- ---------------------------------------------------------------------------
alter table public.ticket_replies enable row level security;
alter table public.ticket_attachments enable row level security;
alter table public.ticket_history enable row level security;
alter table public.notifications enable row level security;
alter table public.sla_rules enable row level security;
alter table public.escalation_rules enable row level security;

-- ---------------------------------------------------------------------------
-- updated_at triggers for the rule tables, reusing the existing
-- public.set_updated_at() function from migration 2 (triggers invoke the
-- function regardless of EXECUTE grants).
-- ---------------------------------------------------------------------------
drop trigger if exists sla_rules_set_updated_at on public.sla_rules;
create trigger sla_rules_set_updated_at
before update on public.sla_rules
for each row execute function public.set_updated_at();

drop trigger if exists escalation_rules_set_updated_at on public.escalation_rules;
create trigger escalation_rules_set_updated_at
before update on public.escalation_rules
for each row execute function public.set_updated_at();
