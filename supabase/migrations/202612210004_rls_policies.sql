-- Project 07: Service Request & Support Ticket Portal
-- Migration 4: Row Level Security policies + authorization helper functions.
-- Builds on migrations 1-3. No storage, no seed data. No SQL executed here.
--
-- Design notes:
-- * Helpers are SECURITY DEFINER (fixed search_path) so they read
--   profiles/team_members/tickets without re-entering RLS (no recursion).
-- * Policies are role-aware and never use USING(true)/WITH CHECK(true).
-- * Column-level GRANTs restrict which columns authenticated users may write
--   (tickets: only staff-operational columns), complementing RLS row rules.
-- * ticket_history and notifications inserts are NOT client-writable; they are
--   written by server-side triggers / service_role (documented below).

-- ---------------------------------------------------------------------------
-- 0. Ensure RLS is enabled on every table (idempotent).
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.teams enable row level security;
alter table public.team_members enable row level security;
alter table public.categories enable row level security;
alter table public.tickets enable row level security;
alter table public.ticket_replies enable row level security;
alter table public.ticket_attachments enable row level security;
alter table public.ticket_history enable row level security;
alter table public.notifications enable row level security;
alter table public.sla_rules enable row level security;
alter table public.escalation_rules enable row level security;
alter table public.ticket_reference_counters enable row level security;

-- ---------------------------------------------------------------------------
-- 1. Authorization helper functions (SECURITY DEFINER, fixed search_path).
-- They return booleans only and never expose row data. Executable by
-- authenticated users (needed by policies/triggers); not by anon/public.
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'admin'
  );
$$;

create or replace function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'staff'
  );
$$;

create or replace function public.is_team_member(p_team_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.team_members tm
    where tm.team_id = p_team_id and tm.user_id = auth.uid()
  );
$$;

-- Can the current user access this ticket (own, assigned, team, or admin)?
create or replace function public.can_access_ticket(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.tickets t
    where t.id = p_ticket_id
      and (
        t.customer_id = auth.uid()
        or t.assigned_to = auth.uid()
        or (t.team_id is not null and public.is_team_member(t.team_id))
        or public.is_admin()
      )
  );
$$;

-- Can the current STAFF/ADMIN access this ticket via assignment or team
-- (admin any; staff only if assigned or a member of the ticket's team)?
-- Customer ownership alone NEVER grants staff-level access.
create or replace function public.can_access_staff_ticket(p_ticket_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1
    from public.tickets t
    where t.id = p_ticket_id
      and (
        public.is_admin()
        or (
          public.is_staff()
          and (
            t.assigned_to = auth.uid()
            or (t.team_id is not null and public.is_team_member(t.team_id))
          )
        )
      )
  );
$$;

-- May the current user VIEW a reply (non-internal on own ticket for customers;
-- staff/admin via staff-ticket access, which excludes customer ownership)?
create or replace function public.can_view_ticket_reply(p_ticket_id uuid, p_is_internal boolean)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.tickets t
    where t.id = p_ticket_id
      and (
        ((public.is_staff() or public.is_admin()) and public.can_access_staff_ticket(p_ticket_id))
        or (
          not (public.is_staff() or public.is_admin())
          and not p_is_internal
          and t.customer_id = auth.uid()
        )
      )
  );
$$;

-- May the current user CREATE a reply (customer on own ticket, non-internal;
-- staff/admin on a staff-accessible ticket; customer ownership is not enough)?
create or replace function public.can_create_reply(p_ticket_id uuid, p_is_internal boolean)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.tickets t
    where t.id = p_ticket_id
      and (
        ((public.is_staff() or public.is_admin()) and public.can_access_staff_ticket(p_ticket_id))
        or (
          not (public.is_staff() or public.is_admin())
          and t.customer_id = auth.uid()
          and not p_is_internal
        )
      )
  );
$$;

-- May the current user VIEW an attachment? Staff/admin via staff-ticket access
-- (no customer-ownership shortcut); customers only see non-internal
-- (reply_id null, or linked to a non-internal reply) attachments on own tickets.
create or replace function public.can_view_attachment(p_ticket_id uuid, p_reply_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.tickets t
    where t.id = p_ticket_id
      and (
        ((public.is_staff() or public.is_admin()) and public.can_access_staff_ticket(p_ticket_id))
        or (
          not (public.is_staff() or public.is_admin())
          and t.customer_id = auth.uid()
          and (
            p_reply_id is null
            or exists (
              select 1 from public.ticket_replies r
              where r.id = p_reply_id and r.ticket_id = p_ticket_id and not r.is_internal_note
            )
          )
        )
      )
  );
$$;

-- May the current user CREATE an attachment on this ticket/reply?
create or replace function public.can_create_attachment(p_ticket_id uuid, p_reply_id uuid)
returns boolean
language sql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
  select exists (
    select 1 from public.tickets t
    where t.id = p_ticket_id
      and (
        ((public.is_staff() or public.is_admin()) and public.can_access_staff_ticket(p_ticket_id))
        or (
          not (public.is_staff() or public.is_admin())
          and t.customer_id = auth.uid()
          and (
            p_reply_id is null
            or exists (
              select 1 from public.ticket_replies r
              where r.id = p_reply_id and r.ticket_id = p_ticket_id and not r.is_internal_note
            )
          )
        )
      )
  );
$$;

-- Can the current user modify a ticket's assignment (assignee/team)?
-- True only for admins, or staff members with staff-ticket access, when the
-- new assignee (if any) is staff/admin (never a customer) and any new team is
-- within the caller's authorized scope (admin: any; staff: a team they belong
-- to). Used by the assignment trigger below.
create or replace function public.can_modify_ticket_assignment(
  p_ticket_id uuid,
  p_new_assigned_to uuid,
  p_new_team_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_assignee_role text;
begin
  if not public.can_access_staff_ticket(p_ticket_id) then
    return false;
  end if;

  if p_new_assigned_to is not null then
    select p.role into v_assignee_role
    from public.profiles p
    where p.id = p_new_assigned_to;

    if v_assignee_role is null or v_assignee_role not in ('staff', 'admin') then
      return false;
    end if;
  end if;

  if p_new_team_id is not null and not public.is_admin() then
    if not public.is_team_member(p_new_team_id) then
      return false;
    end if;
  end if;

  return true;
end;
$$;

-- BEFORE UPDATE trigger: validate the assignment whenever assignee or team
-- actually changes. RLS WITH CHECK cannot compare OLD vs NEW, so this trigger
-- (using the definer helper above) enforces the rule without weakening RLS.
create or replace function public.validate_ticket_assignment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.assigned_to is distinct from old.assigned_to
     or new.team_id is distinct from old.team_id then
    if not public.can_modify_ticket_assignment(new.id, new.assigned_to, new.team_id) then
      raise exception 'Invalid ticket assignment: assignee must be staff/admin and team must be within your scope'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

create trigger tickets_validate_assignment_before_update
before update on public.tickets
for each row execute function public.validate_ticket_assignment();

-- Grant execute only to authenticated; revoke from public/anon/service_role.
revoke execute on function public.is_admin() from public, anon, service_role;
revoke execute on function public.is_staff() from public, anon, service_role;
revoke execute on function public.is_team_member(uuid) from public, anon, service_role;
revoke execute on function public.can_access_ticket(uuid) from public, anon, service_role;
revoke execute on function public.can_access_staff_ticket(uuid) from public, anon, service_role;
revoke execute on function public.can_view_ticket_reply(uuid, boolean) from public, anon, service_role;
revoke execute on function public.can_create_reply(uuid, boolean) from public, anon, service_role;
revoke execute on function public.can_view_attachment(uuid, uuid) from public, anon, service_role;
revoke execute on function public.can_create_attachment(uuid, uuid) from public, anon, service_role;
revoke execute on function public.can_modify_ticket_assignment(uuid, uuid, uuid) from public, anon, service_role;
revoke execute on function public.validate_ticket_assignment() from public, anon, authenticated;

grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_staff() to authenticated;
grant execute on function public.is_team_member(uuid) to authenticated;
grant execute on function public.can_access_ticket(uuid) to authenticated;
grant execute on function public.can_access_staff_ticket(uuid) to authenticated;
grant execute on function public.can_view_ticket_reply(uuid, boolean) to authenticated;
grant execute on function public.can_create_reply(uuid, boolean) to authenticated;
grant execute on function public.can_view_attachment(uuid, uuid) to authenticated;
grant execute on function public.can_create_attachment(uuid, uuid) to authenticated;
grant execute on function public.can_modify_ticket_assignment(uuid, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Table privileges (explicit). RLS still enforces the actual access.
-- ---------------------------------------------------------------------------

-- profiles: read via RLS; update only full_name (role/email/id not writable by clients).
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;

-- teams: read via RLS; admin-only writes enforced by RLS policies below.
revoke all on public.teams from anon, authenticated;
grant select on public.teams to authenticated;
grant insert, update, delete on public.teams to authenticated;

-- team_members: read via RLS; admin-only writes enforced by RLS policies.
revoke all on public.team_members from anon, authenticated;
grant select on public.team_members to authenticated;
grant insert, update, delete on public.team_members to authenticated;

-- categories: read via RLS; admin-only writes enforced by RLS policies.
revoke all on public.categories from anon, authenticated;
grant select on public.categories to authenticated;
grant insert, update, delete on public.categories to authenticated;

-- tickets: staff-operational columns only (no subject/description/customer_id/
-- category_id/reference/deadline edits via the API). INSERT is column-level so
-- clients can only supply the customer-owned fields; `reference` is set by the
-- server-side BEFORE INSERT trigger and status/priority/etc. use defaults.
-- Delete is admin-only by RLS.
revoke all on public.tickets from anon, authenticated;
grant select on public.tickets to authenticated;
grant insert (customer_id, category_id, subject, description) on public.tickets to authenticated;
grant update (status, priority, assigned_to, team_id) on public.tickets to authenticated;
grant delete on public.tickets to authenticated;

-- ticket_replies: read + create only; no client update/delete.
revoke all on public.ticket_replies from anon, authenticated;
grant select on public.ticket_replies to authenticated;
grant insert on public.ticket_replies to authenticated;

-- ticket_attachments: read + create only; no client update/delete.
revoke all on public.ticket_attachments from anon, authenticated;
grant select on public.ticket_attachments to authenticated;
grant insert on public.ticket_attachments to authenticated;

-- ticket_history: read only; inserts/updates/deletes are server-side only.
revoke all on public.ticket_history from anon, authenticated;
grant select on public.ticket_history to authenticated;

-- notifications: read + mark-read (is_read) only; no client insert/delete.
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (is_read) on public.notifications to authenticated;

-- sla_rules / escalation_rules: read via RLS; admin-only writes via RLS.
revoke all on public.sla_rules from anon, authenticated;
grant select on public.sla_rules to authenticated;
grant insert, update, delete on public.sla_rules to authenticated;

revoke all on public.escalation_rules from anon, authenticated;
grant select on public.escalation_rules to authenticated;
grant insert, update, delete on public.escalation_rules to authenticated;

-- ---------------------------------------------------------------------------
-- 3. PROFILES policies
-- ---------------------------------------------------------------------------
-- Read: own profile; admins all; staff may read customers tied to accessible tickets.
create policy profiles_select_authenticated on public.profiles
for select to authenticated
using (
  id = auth.uid()
  or public.is_admin()
  or (
    public.is_staff()
    and exists (
      select 1 from public.tickets t
      where t.customer_id = profiles.id and public.can_access_ticket(t.id)
    )
  )
);

-- Update: own profile only. Role/email/id are not writable by clients because
-- the UPDATE grant is column-level (full_name only); role changes must be done
-- via service_role/backend (see ADMIN BOOTSTRAP).
create policy profiles_update_own on public.profiles
for update to authenticated
using (id = auth.uid())
with check (id = auth.uid());

-- No INSERT/DELETE policies for authenticated: profiles are created by the
-- signup trigger (handle_new_user) and deleted via account deletion (service_role).

-- ---------------------------------------------------------------------------
-- 4. TEAMS / TEAM MEMBERS policies
-- ---------------------------------------------------------------------------
-- Read: admins all; members of the team.
create policy teams_select_member_or_admin on public.teams
for select to authenticated
using (public.is_admin() or public.is_team_member(id));

-- Writes: admins only.
create policy teams_insert_admin on public.teams
for insert to authenticated
with check (public.is_admin());

create policy teams_update_admin on public.teams
for update to authenticated
using (public.is_admin())
with check (public.is_admin());

create policy teams_delete_admin on public.teams
for delete to authenticated
using (public.is_admin());

-- Read team memberships: own memberships or admin.
create policy team_members_select_self_or_admin on public.team_members
for select to authenticated
using (user_id = auth.uid() or public.is_admin());

-- Writes: admins only (prevents self-join / membership tampering).
create policy team_members_insert_admin on public.team_members
for insert to authenticated
with check (public.is_admin());

create policy team_members_update_admin on public.team_members
for update to authenticated
using (public.is_admin())
with check (public.is_admin());

create policy team_members_delete_admin on public.team_members
for delete to authenticated
using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 5. CATEGORIES policies
-- ---------------------------------------------------------------------------
-- Read: active categories for everyone; staff/admin may read all (incl. inactive).
create policy categories_select_read on public.categories
for select to authenticated
using (is_active or public.is_staff() or public.is_admin());

-- Writes: admins only.
create policy categories_insert_admin on public.categories
for insert to authenticated
with check (public.is_admin());

create policy categories_update_admin on public.categories
for update to authenticated
using (public.is_admin())
with check (public.is_admin());

create policy categories_delete_admin on public.categories
for delete to authenticated
using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 6. TICKETS policies
-- ---------------------------------------------------------------------------
-- Read: owner, assigned, team member, or admin (via can_access_ticket).
create policy tickets_select_accessible on public.tickets
for select to authenticated
using (public.can_access_ticket(id));

-- Create: customer creates their own unassigned ticket; admins may create any.
create policy tickets_insert_customer_or_admin on public.tickets
for insert to authenticated
with check (
  (customer_id = auth.uid() and assigned_to is null and team_id is null)
  or public.is_admin()
);

-- Update: staff/admin on staff-accessible tickets (assigned/team/admin only;
-- customer ownership does not grant update). Customers have no UPDATE policy
-- and only staff-operational columns are grantable, so customers cannot change
-- priority/assignment/team/status/deadlines. Assignment validity is enforced
-- by tickets_validate_assignment_before_update.
create policy tickets_update_staff_admin on public.tickets
for update to authenticated
using (public.can_access_staff_ticket(id))
with check (public.can_access_staff_ticket(id));

-- Delete: admins only.
create policy tickets_delete_admin on public.tickets
for delete to authenticated
using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 7. TICKET REPLIES policies
-- ---------------------------------------------------------------------------
-- Read: non-internal replies on own tickets (customers); all replies on
-- accessible tickets (staff/admin). Uses definer helper to avoid nested RLS.
create policy ticket_replies_select_visible on public.ticket_replies
for select to authenticated
using (public.can_view_ticket_reply(ticket_id, is_internal_note));

-- Create: customer on own ticket (non-internal) or staff/admin on accessible
-- ticket; author must be the caller.
create policy ticket_replies_insert_visible on public.ticket_replies
for insert to authenticated
with check (
  author_id = auth.uid()
  and public.can_create_reply(ticket_id, is_internal_note)
);

-- No UPDATE/DELETE policies: replies are immutable from the client.

-- ---------------------------------------------------------------------------
-- 8. TICKET ATTACHMENTS policies
-- ---------------------------------------------------------------------------
-- Read: customers see non-internal attachments on own tickets; staff/admin see
-- all on accessible tickets. Definer helper handles reply/internal logic.
create policy ticket_attachments_select_visible on public.ticket_attachments
for select to authenticated
using (public.can_view_attachment(ticket_id, reply_id));

-- Create: only on accessible tickets; customer may only attach ticket-level or
-- non-internal-reply files; uploader must be the caller. Staff/admin may attach
-- on accessible tickets (including internal context).
create policy ticket_attachments_insert_visible on public.ticket_attachments
for insert to authenticated
with check (
  uploaded_by = auth.uid()
  and public.can_create_attachment(ticket_id, reply_id)
);

-- No UPDATE/DELETE policies: attachments are immutable from the client.

-- ---------------------------------------------------------------------------
-- 9. TICKET HISTORY policies
-- ---------------------------------------------------------------------------
-- Read: staff/admin on staff-accessible tickets (assigned/team/admin; customer
-- ownership alone is not staff access). Customers receive NO history access
-- (old_value/new_value may contain internal details).
-- INSERT/UPDATE/DELETE: no policies for authenticated — history is written by
-- server-side triggers / service_role only.
create policy ticket_history_select_staff_admin on public.ticket_history
for select to authenticated
using (public.can_access_staff_ticket(ticket_id));

-- ---------------------------------------------------------------------------
-- 10. NOTIFICATIONS policies
-- ---------------------------------------------------------------------------
-- Read: own notifications only.
create policy notifications_select_own on public.notifications
for select to authenticated
using (user_id = auth.uid());

-- Update: mark own notifications as read (is_read only, via column grant).
create policy notifications_update_own on public.notifications
for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

-- No INSERT/DELETE policies for authenticated: notifications are created by the
-- system and removed via service_role/backend.

-- ---------------------------------------------------------------------------
-- 11. SLA_RULES / ESCALATION_RULES policies
-- ---------------------------------------------------------------------------
-- SLA: admins read/manage all; staff read active rules; customers excluded.
create policy sla_rules_select_read on public.sla_rules
for select to authenticated
using (public.is_admin() or (public.is_staff() and is_active));

create policy sla_rules_insert_admin on public.sla_rules
for insert to authenticated
with check (public.is_admin());

create policy sla_rules_update_admin on public.sla_rules
for update to authenticated
using (public.is_admin())
with check (public.is_admin());

create policy sla_rules_delete_admin on public.sla_rules
for delete to authenticated
using (public.is_admin());

-- Escalation: admins read/manage only (staff read not granted by spec).
create policy escalation_rules_select_admin on public.escalation_rules
for select to authenticated
using (public.is_admin());

create policy escalation_rules_insert_admin on public.escalation_rules
for insert to authenticated
with check (public.is_admin());

create policy escalation_rules_update_admin on public.escalation_rules
for update to authenticated
using (public.is_admin())
with check (public.is_admin());

create policy escalation_rules_delete_admin on public.escalation_rules
for delete to authenticated
using (public.is_admin());

-- ============================================================================
-- ADMIN BOOTSTRAP (do not hardcode IDs; perform via service_role / SQL editor)
-- ----------------------------------------------------------------------------
-- The signup trigger (handle_new_user, migration 2) always creates profiles
-- with role = 'customer'. There is no client path to set 'admin'.
-- To create the FIRST admin safely:
--   1. Sign up a normal user through the app (profile becomes 'customer').
--   2. Using the Supabase service_role key or the SQL editor (server-side only),
--      verify that user's identity out-of-band, then set:
--        update public.profiles set role = 'admin' where id = '<verified-uuid>';
--   3. Never enable public signup with a role in raw_user_meta_data; the
--      trigger ignores any supplied role.
-- Role changes are intentionally not available to the `authenticated` role
-- (profiles UPDATE grant is column-level: full_name only). Admins are managed
-- via service_role/backend, not self-service.
-- ============================================================================

-- ============================================================================
-- OPERATIONS THAT MUST USE SECURE RPC / BACKEND, NOT DIRECT CLIENT WRITES
-- ----------------------------------------------------------------------------
-- * ticket_history inserts: no client insert policy; write via triggers or
--   service_role RPC.
-- * notifications inserts: no client insert policy; write via triggers/RPC.
-- * reference generation: server-side BEFORE INSERT trigger (migration 2);
--   clients must not supply `reference`.
-- * attachments storage upload: Storage policies are a separate concern (not
--   in this migration); the DB row insert is gated by RLS above.
-- * role escalation / admin bootstrap: service_role / SQL editor only.
-- * ticket subject/description edits and ticket deletion by staff: not granted
--   to `authenticated`; use service_role/backend or add an explicit policy.
-- ============================================================================
