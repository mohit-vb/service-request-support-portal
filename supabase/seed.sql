-- Project 07: Service Request & Support Ticket Portal
-- supabase/seed.sql — safe, repeatable, idempotent reference/lookup data.
--
-- PREREQUISITES / EXECUTION ORDER
--   1. Apply migrations 1-7 in order (see README). This seed must run AFTER the
--      schema exists (teams, categories, sla_rules, escalation_rules).
--   2. Run this file with a role that can write these reference tables — the
--      Supabase SQL Editor (runs as the table owner) or the service_role key via
--      the SQL Editor / an authorized server script. Do NOT run it as an
--      end-user `authenticated` session: these tables have RLS with
--      admin-only write policies (teams/categories/escalation_rules) and the
--      seed must not weaken or bypass any policy — it simply uses a privileged
--      maintenance role to load reference data. No RLS is disabled and no
--      policy is modified by this file.
--   3. This file does NOT touch auth.users, profiles, tickets, replies,
--      attachments, history, or notifications. No users, passwords, or demo
--      accounts are created here. Create real accounts via Supabase Auth
--      (see README) before adding tickets/team memberships.
--
-- IDEMPOTENCY
--   - teams and escalation_rules have no unique constraint on `name`, so they
--     are inserted only when not already present (NOT EXISTS guard).
--   - categories and sla_rules have unique constraints on `name` / `priority`,
--     so ON CONFLICT is used.
-- Repeated execution updates nothing new and inserts no duplicates.

-- ---------------------------------------------------------------------------
-- 1. Teams (IT Support, Technical Support, Billing & Accounts)
--    teams.name has NO unique constraint, so guard with NOT EXISTS.
-- ---------------------------------------------------------------------------
insert into public.teams (name, description)
select n.name, n.description
from (
  values
    ('IT Support',      'General infrastructure, hardware, and IT helpdesk.'),
    ('Technical Support','Application and technical issue resolution.'),
    ('Billing & Accounts','Billing, invoices, and account management.')
) as n (name, description)
where not exists (
  select 1 from public.teams t where t.name = n.name
);

-- ---------------------------------------------------------------------------
-- 2. Categories (Account Access, Technical Issue, Billing, General Inquiry)
--    categories.name is UNIQUE, so ON CONFLICT (name) is safe.
-- ---------------------------------------------------------------------------
insert into public.categories (name, description, is_active)
values
  ('Account Access',  'Login, password reset, account access, and identity issues.', true),
  ('Technical Issue', 'Application errors, bugs, and technical troubleshooting.',   true),
  ('Billing',         'Invoices, payments, subscriptions, and billing disputes.',   true),
  ('General Inquiry', 'General questions not fitting other categories.',             true)
on conflict (name) do update
  set description = excluded.description,
      is_active   = excluded.is_active;

-- ---------------------------------------------------------------------------
-- 3. SLA rules (one row per priority; priority is UNIQUE)
--    Reasonable targets (minutes). First response is faster than resolution.
-- ---------------------------------------------------------------------------
insert into public.sla_rules (priority, first_response_minutes, resolution_minutes, is_active)
values
  ('low',    240, 1440, true),   -- 4h first response, 1-day resolution
  ('normal', 120,  720, true),   -- 2h first response, 12h resolution
  ('high',    60,  240, true),   -- 1h first response, 4h resolution
  ('urgent',  15,   120, true)   -- 15m first response, 2h resolution
on conflict (priority) do update
  set first_response_minutes = excluded.first_response_minutes,
      resolution_minutes     = excluded.resolution_minutes,
      is_active              = excluded.is_active;

-- ---------------------------------------------------------------------------
-- 4. Escalation rules (example rules)
--    escalation_rules has NO unique constraint on name, so guard with NOT EXISTS.
--    escalate_to_team_id references public.teams, so teams must exist first.
--    priority is nullable; minutes_before_escalation must be > 0.
-- ---------------------------------------------------------------------------
insert into public.escalation_rules (name, priority, minutes_before_escalation, escalate_to_team_id, is_active)
select n.name, n.priority, n.minutes_before_escalation, t.id, true
from (
  values
    ('Urgent -> IT Support',        'urgent', 15, 'IT Support'::text),
    ('High -> Technical Support',   'high',   60, 'Technical Support'::text),
    ('Normal -> Billing & Accounts','normal', 240, 'Billing & Accounts'::text)
) as n (name, priority, minutes_before_escalation, team_name)
-- resolve the target team by name (teams must already exist from step 1)
cross join lateral (
  select id from public.teams where name = n.team_name
) t
where not exists (
  select 1 from public.escalation_rules e where e.name = n.name
);

-- Note: if a referenced team name is missing, the lateral join yields no row,
-- so the escalation rule is skipped rather than inserted with a bad FK. Ensure
-- the teams in step 1 exist before running this seed.

-- ---------------------------------------------------------------------------
-- Done. Verify with:
--   select count(*) from public.teams;
--   select count(*) from public.categories;
--   select priority, first_response_minutes, resolution_minutes
--     from public.sla_rules order by priority;
--   select name, priority, minutes_before_escalation, escalate_to_team_id
--     from public.escalation_rules;
-- Re-running this file is safe: no duplicates are created and nothing is
-- deleted. No auth users, profiles, tickets, replies, attachments, history, or
-- notifications are created here.
