-- Project 07: Service Request & Support Ticket Portal
-- Migration 6: secure unassigned-ticket queue and atomic claiming for staff.
-- Builds on migrations 1-5. Source of truth:
--   tickets(id, ..., customer_id, priority, status, assigned_to, team_id,
--           first_response_due_at, resolution_due_at, first_response_at,
--           created_at, updated_at)
--   Existing helpers (M4): is_admin(), is_staff(), is_team_member(uuid),
--     can_access_ticket(uuid), can_access_staff_ticket(uuid),
--     can_modify_ticket_assignment(uuid, uuid, uuid).
--   Existing tickets triggers: tickets_set_reference_before_insert (M2),
--     tickets_set_updated_at / tickets_recalc_sla_before_update (M2/M5),
--     tickets_validate_assignment_before_update (M4),
--     tickets_log_insert / tickets_log_update (M5).
--
-- This migration:
--   * keeps can_access_staff_ticket restricted to admins/assigned/team and adds
--     a separate can_view_unassigned_queue_ticket helper (staff-only, unassigned)
--     so staff can VIEW the queue without gaining UPDATE/reply/attachment/history
--     access to unclaimed tickets; recreates the tickets SELECT policy to use
--     both (customers own / staff assigned-team / staff unassigned queue / admins all);
--   * redefines validate_ticket_assignment() to permit a special CLAIM transition
--     (old fully unassigned -> staff self-claim, only assigned_to changes) while
--     preserving normal assignment validation for accessible tickets;
--   * keeps claim_unassigned_ticket(uuid): staff-only atomic claim that sets
--     assigned_to = auth.uid() only (no priority/status/other fields), using a
--     conditional UPDATE for atomicity, relying on existing history/updated_at/
--     assignment triggers (no manual history inserts);
--   * re-asserts helper execute privileges (authenticated only).
--
-- Security: SECURITY DEFINER with fixed search_path; no table grants or RLS
-- policies are changed or weakened; the function only assigns the caller and
-- cannot modify priority/status/other fields. No SQL executed; no Storage;
-- no seed data; no frontend changes.

-- ---------------------------------------------------------------------------
-- 1. Staff ticket visibility: REVERT the broad helper and add a dedicated
--    queue-view helper. can_access_staff_ticket stays restricted to admins,
--    assigned staff, and members of the assigned team (so staff CANNOT UPDATE
--    or operate on internal replies/attachments/history of unclaimed tickets).
--    A separate helper lets staff VIEW (SELECT) the unassigned queue only.
--    Admins retain access to all via existing policies (can_access_staff_ticket
--    includes is_admin; the SELECT policy below also includes is_admin).
-- ---------------------------------------------------------------------------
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

-- Can the current STAFF member VIEW (but not operate on) an unassigned ticket?
-- True only for authenticated staff when both assignment fields are NULL.
-- Admins do not need this helper (they see all via can_access_staff_ticket /
-- the SELECT policy). Customers never qualify (not staff).
create or replace function public.can_view_unassigned_queue_ticket(p_ticket_id uuid)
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
      and t.assigned_to is null
      and t.team_id is null
      and public.is_staff()
  );
$$;

-- Execute privileges: authenticated staff may call both helpers; not anon/public.
revoke execute on function public.can_access_staff_ticket(uuid) from public, anon;
grant execute on function public.can_access_staff_ticket(uuid) to authenticated;

revoke execute on function public.can_view_unassigned_queue_ticket(uuid) from public, anon, service_role;
grant execute on function public.can_view_unassigned_queue_ticket(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Recreate the tickets SELECT policy so staff can see the queue (unassigned)
--    while keeping customer-owned and assigned/team access. UPDATE/INSERT/DELETE
--    policies are unchanged and still use the RESTRICTED can_access_staff_ticket,
--    so staff cannot modify unclaimed tickets through the API.
-- ---------------------------------------------------------------------------
drop policy if exists tickets_select_accessible on public.tickets;
create policy tickets_select_accessible on public.tickets
for select to authenticated
using (
  customer_id = auth.uid()
  or public.is_admin()
  or public.can_access_staff_ticket(id)
  or public.can_view_unassigned_queue_ticket(id)
);

-- ---------------------------------------------------------------------------
-- 3. Assignment validation: add a special CLAIM transition while preserving
--    normal assignment validation for already-accessible tickets.
--    The claim transition is allowed ONLY when:
--      - the OLD ticket is completely unassigned (assigned_to IS NULL AND team_id IS NULL),
--      - the authenticated user is staff,
--      - the NEW assigned_to equals auth.uid() (self-claim),
--      - team_id remains NULL,
--      - and NO other field changed (compared via jsonb, ignoring assigned_to
--        and the updated_at bump from the BEFORE UPDATE timestamp trigger).
--    This keeps staff from changing priority/status/unrelated fields and keeps
--    the normal can_modify_ticket_assignment validation for all other cases.
--    The existing tickets_validate_assignment_before_update trigger calls this
--    function by name, so redefining it here updates enforcement in place.
-- ---------------------------------------------------------------------------
create or replace function public.validate_ticket_assignment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  -- Special claim transition: old fully unassigned, staff claimant, only
  -- assigned_to changes (to auth.uid()), team_id stays NULL, and every other
  -- column (except assigned_to and the updated_at bump) is identical.
  if old.assigned_to is null
     and old.team_id is null
     and new.assigned_to = auth.uid()
     and new.team_id is null
     and new.assigned_to is not null
     and public.is_staff()
     and (to_jsonb (new) - 'assigned_to' - 'updated_at')
         = (to_jsonb (old) - 'assigned_to' - 'updated_at')
  then
    return new;
  end if;

  -- Normal assignment validation for already-accessible tickets (unchanged
  -- behavior): reject assignments to customers or out-of-scope teams.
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

-- ---------------------------------------------------------------------------
-- 2. Atomic ticket claiming for staff (preserved).
--    - Only authenticated staff may claim (raises 42501 otherwise).
--    - The ticket must exist and be unassigned (assigned_to IS NULL AND team_id IS NULL).
--    - Sets assigned_to = auth.uid() ONLY (no priority/status/other fields).
--    - A single conditional UPDATE is atomic: concurrent claimers serialize on
--      the row lock; the loser re-evaluates the WHERE under READ COMMITTED and
--      updates 0 rows, so the same ticket cannot be claimed twice.
--    - The normal UPDATE path fires existing triggers: tickets_set_updated_at
--      (updated_at), the redefined validate_ticket_assignment (M6, claim
--      transition), and tickets_log_update (M5 history + assignment
--      notification). No manual history inserts; no duplicate history rows.
-- Returns a clear success/failure result.
-- ---------------------------------------------------------------------------
create or replace function public.claim_unassigned_ticket(p_ticket_id uuid)
returns table (success boolean, message text)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_updated integer;
begin
  -- Only staff may claim (admins are not restricted here but are not "staff";
  -- they retain full admin access via existing policies and do not need this RPC).
  if not public.is_staff() then
    raise exception 'Only staff members can claim unassigned tickets'
      using errcode = '42501';
  end if;

  -- Atomic claim: conditional UPDATE with row-lock semantics. The WHERE requires
  -- the ticket to be unassigned; a concurrent claimer will find it assigned and
  -- update 0 rows.
  update public.tickets
     set assigned_to = auth.uid()
   where id = p_ticket_id
     and assigned_to is null
     and team_id is null;

  get diagnostics v_updated = row_count;

  if v_updated = 1 then
    success := true;
    message := 'Ticket claimed successfully.';
  else
    success := false;
    message := 'Ticket is not available (not found, already assigned, or assigned to a team).';
  end if;

  return next;
end;
$$;

-- Execute: authenticated staff may call; not for anon/public. (Revoking from
-- PUBLIC removes the default execute grant; service_role does not receive it.)
revoke execute on function public.claim_unassigned_ticket(uuid) from public, anon;
grant execute on function public.claim_unassigned_ticket(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Notes / limitations
-- ---------------------------------------------------------------------------
-- * Claiming performs a normal UPDATE on assigned_to only. It does not touch
--   priority, status, team_id, due dates, or any other protected field.
-- * History: the AFTER UPDATE trigger (M5 log_ticket_changes) records an
--   'assigned_to_changed' history row and notifies assignees/team; updated_at
--   is maintained by the M2 BEFORE UPDATE trigger. No manual history inserts.
-- * Concurrency: the conditional UPDATE is atomic; the second concurrent claimer
--   updates 0 rows and receives success = false.
-- * Side effect: the assignment-triggered notification (M5) may also notify the
--   newly-assigned claimant ("Ticket updated"). This is a byproduct of the
--   existing assignment-notification logic, which this migration does not alter.
-- * team_id is left NULL after a self-claim (the ticket was unassigned and the
--   function only sets assigned_to). The claimant is reachable via assigned_to.
-- * The function is restricted to role = 'staff'; admins retain full access via
--   existing admin policies rather than this RPC.
-- * Staff may VIEW unassigned tickets (queue) via can_view_unassigned_queue_ticket
--   in the SELECT policy, but CANNOT UPDATE/modify them through the API: the
--   UPDATE policy still uses the restricted can_access_staff_ticket (assigned/
--   team/admin only), and the assignment-validation trigger only permits the
--   special claim transition (old fully unassigned -> staff self-claim, only
--   assigned_to changes). Internal replies/attachments/history remain
--   inaccessible to staff on unclaimed tickets.
-- * The claiming function itself only performs the assignment and never changes
--   priority or status; the claim transition in validate_ticket_assignment
--   additionally requires that no other field (besides assigned_to and the
--   updated_at bump) changed.
