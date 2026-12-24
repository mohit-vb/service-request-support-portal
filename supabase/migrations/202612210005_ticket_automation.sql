-- Project 07: Service Request & Support Ticket Portal
-- Migration 5: ticket automation — history, notifications, and SLA tracking.
-- Builds on migrations 1-4. Uses the actual schema as source of truth:
--   tickets(id, reference, customer_id, category_id, subject, description,
--           priority, status, assigned_to, team_id, due_at,
--           first_response_due_at, resolution_due_at, created_at, updated_at)
--   ticket_replies(id, ticket_id, author_id, message, is_internal_note, created_at)
--   ticket_history(id, ticket_id, actor_id, action, old_value, new_value, created_at)
--   notifications(id, user_id, ticket_id, title, message, is_read, created_at)
--   sla_rules(id, priority[unique], first_response_minutes, resolution_minutes,
--            is_active, created_at, updated_at)
-- Existing helpers from M4: is_admin/is_staff/is_team_member/can_access_ticket/
-- can_access_staff_ticket/can_modify_ticket_assignment. Existing tickets triggers:
-- tickets_set_reference_before_insert (M2), tickets_set_updated_at (M2),
-- tickets_validate_assignment_before_update (M4).
--
-- This migration:
--   * adds tickets.first_response_at (nullable) if absent;
--   * computes first_response_due_at/resolution_due_at from the ACTIVE sla_rules
--     row for the ticket priority on INSERT and recalculates them on PRIORITY
--     change (no invented deadlines if the rule is missing/inactive);
--   * logs ticket_history on INSERT (creation) and UPDATE (per changed field),
--     using SECURITY DEFINER so history cannot be bypassed client-side;
--   * notifies assignees/team on creation and assignment changes, notifies the
--     customer on a public staff reply, notifies assigned staff on a customer
--     reply, and NEVER notifies for internal notes;
--   * sets tickets.first_response_at on the first public staff/admin reply, once.
--
-- Security: all new trigger functions are SECURITY DEFINER with fixed
-- search_path; clients still have no INSERT/UPDATE/DELETE on ticket_history or
-- notifications, and no extra table privileges are granted. RLS is unchanged.
-- No SQL executed; no Storage; no seed data; no frontend changes.

-- ---------------------------------------------------------------------------
-- 0. first_response_at column (nullable; not present in M1-M4).
-- ---------------------------------------------------------------------------
alter table public.tickets
  add column if not exists first_response_at timestamptz;

-- ---------------------------------------------------------------------------
-- 1. BEFORE INSERT on tickets: compute SLA due dates from the active rule for
--    the ticket priority. If no active rule exists, leave deadlines NULL (do
--    not invent deadlines). first_response_at is set later on first reply.
-- ---------------------------------------------------------------------------
create or replace function public.tickets_set_sla_before_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_fr integer;
  v_res integer;
begin
  select s.first_response_minutes, s.resolution_minutes
    into v_fr, v_res
  from public.sla_rules s
  where s.priority = new.priority and s.is_active
  limit 1;

  if v_fr is not null and v_res is not null then
    new.first_response_due_at := now() + (v_fr || ' minutes')::interval;
    new.resolution_due_at := now() + (v_res || ' minutes')::interval;
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. BEFORE UPDATE on tickets: when PRIORITY changes, recalculate both SLA
--    due dates from the new priority's ACTIVE rule. If the new priority has no
--    active rule, leave the existing deadlines unchanged (do not invent).
--    first_response_at is deliberately NOT reset (preserve once set).
-- ---------------------------------------------------------------------------
create or replace function public.tickets_recalc_sla_before_update()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_fr integer;
  v_res integer;
begin
  if new.priority is distinct from old.priority then
    select s.first_response_minutes, s.resolution_minutes
      into v_fr, v_res
    from public.sla_rules s
    where s.priority = new.priority and s.is_active
    limit 1;

    if v_fr is not null and v_res is not null then
      new.first_response_due_at := now() + (v_fr || ' minutes')::interval;
      new.resolution_due_at := now() + (v_res || ' minutes')::interval;
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Notify the ticket's assignee and staff/admin team members (excluding an
--    optional user). SECURITY DEFINER; inserts into notifications directly
--    (clients have no INSERT privilege). One row per distinct recipient.
-- ---------------------------------------------------------------------------
create or replace function public.notify_ticket_assignees(
  p_ticket_id uuid,
  p_exclude_user_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into public.notifications (user_id, ticket_id, title, message)
  select distinct u.id, p_ticket_id,
                 'Ticket updated',
                 'A ticket you are assigned to or managing has been updated.'
  from public.tickets t
  join lateral (
    select t.assigned_to as id
    union all
    select tm.user_id
    from public.team_members tm
    where tm.team_id = t.team_id
  ) u on true
  join public.profiles p on p.id = u.id and p.role in ('staff', 'admin')
  where t.id = p_ticket_id
    and (p_exclude_user_id is null or u.id <> p_exclude_user_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. AFTER INSERT on tickets: record creation history and notify assignees
--    (no-op for unassigned/unteamed customer tickets). SECURITY DEFINER.
-- ---------------------------------------------------------------------------
create or replace function public.log_ticket_creation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  insert into public.ticket_history (ticket_id, actor_id, action, old_value, new_value)
  values (new.id, auth.uid(), 'ticket_created', null, to_jsonb (new));

  perform public.notify_ticket_assignees (new.id);
  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. AFTER UPDATE on tickets: log each changed tracked field once (no duplicate
--    rows per field), and notify assignees/team when assignment changes.
--    SECURITY DEFINER. actor_id = auth.uid() (NULL for system changes).
-- ---------------------------------------------------------------------------
create or replace function public.log_ticket_changes()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
begin
  if new.status is distinct from old.status then
    insert into public.ticket_history (ticket_id, actor_id, action, old_value, new_value)
    values (new.id, auth.uid(), 'status_changed', to_jsonb (old.status), to_jsonb (new.status));

    -- Notify the ticket's customer when the status becomes customer-relevant
    -- (waiting_for_customer, resolved, closed). Skip when the customer is the
    -- actor. Internal notes are not involved; messages contain no internal data.
    -- The status-changed guard ensures at most one notification per transition.
    if new.status in ('waiting_for_customer', 'resolved', 'closed')
       and new.customer_id is not null
       and auth.uid() is distinct from new.customer_id then
      insert into public.notifications (user_id, ticket_id, title, message)
      values (
        new.customer_id,
        new.id,
        case new.status
          when 'waiting_for_customer' then 'Action needed from you'
          when 'resolved' then 'Ticket resolved'
          when 'closed' then 'Ticket closed'
        end,
        case new.status
          when 'waiting_for_customer' then 'Our team needs your input to continue this ticket.'
          when 'resolved' then 'Your ticket has been resolved. Please review and confirm.'
          when 'closed' then 'Your ticket has been closed.'
        end
      );
    end if;
  end if;

  if new.priority is distinct from old.priority then
    insert into public.ticket_history (ticket_id, actor_id, action, old_value, new_value)
    values (new.id, auth.uid(), 'priority_changed', to_jsonb (old.priority), to_jsonb (new.priority));
  end if;

  if new.assigned_to is distinct from old.assigned_to then
    insert into public.ticket_history (ticket_id, actor_id, action, old_value, new_value)
    values (new.id, auth.uid(), 'assigned_to_changed', to_jsonb (old.assigned_to), to_jsonb (new.assigned_to));
  end if;

  if new.team_id is distinct from old.team_id then
    insert into public.ticket_history (ticket_id, actor_id, action, old_value, new_value)
    values (new.id, auth.uid(), 'team_id_changed', to_jsonb (old.team_id), to_jsonb (new.team_id));
  end if;

  if new.first_response_due_at is distinct from old.first_response_due_at then
    insert into public.ticket_history (ticket_id, actor_id, action, old_value, new_value)
    values (new.id, auth.uid(), 'first_response_due_at_changed',
            to_jsonb (old.first_response_due_at), to_jsonb (new.first_response_due_at));
  end if;

  if new.resolution_due_at is distinct from old.resolution_due_at then
    insert into public.ticket_history (ticket_id, actor_id, action, old_value, new_value)
    values (new.id, auth.uid(), 'resolution_due_at_changed',
            to_jsonb (old.resolution_due_at), to_jsonb (new.resolution_due_at));
  end if;

  if new.due_at is distinct from old.due_at then
    insert into public.ticket_history (ticket_id, actor_id, action, old_value, new_value)
    values (new.id, auth.uid(), 'due_at_changed',
            to_jsonb (old.due_at), to_jsonb (new.due_at));
  end if;

  if new.first_response_at is distinct from old.first_response_at then
    insert into public.ticket_history (ticket_id, actor_id, action, old_value, new_value)
    values (new.id, auth.uid(), 'first_response_at_changed',
            to_jsonb (old.first_response_at), to_jsonb (new.first_response_at));
  end if;

  if new.assigned_to is distinct from old.assigned_to
     or new.team_id is distinct from old.team_id then
    perform public.notify_ticket_assignees (new.id);
  end if;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. AFTER INSERT on ticket_replies: set first_response_at on the first public
--    staff/admin response (once, never reset), and create notifications:
--      * public staff/admin reply -> notify the customer (not the author);
--      * public customer reply -> notify assigned staff / admin team members
--        (excluding the customer);
--      * internal note -> NO customer notification.
--    SECURITY DEFINER; notifications are inserted server-side only.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_reply()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_author_role text;
  v_ticket record;
begin
  select p.role into v_author_role
  from public.profiles p
  where p.id = new.author_id;

  select * into v_ticket
  from public.tickets t
  where t.id = new.ticket_id;

  if not found then
    return null;
  end if;

  if new.is_internal_note then
    -- Internal notes never notify the customer and never count as first response.
    return null;
  end if;

  if v_author_role in ('staff', 'admin') then
    if v_ticket.first_response_at is null then
      update public.tickets
         set first_response_at = now()
       where id = new.ticket_id
         and first_response_at is null;
    end if;

    if v_ticket.customer_id is not null and v_ticket.customer_id <> new.author_id then
      insert into public.notifications (user_id, ticket_id, title, message)
      values (v_ticket.customer_id, new.ticket_id, 'New reply', 'A staff member replied to your ticket.');
    end if;
  else
    -- Customer reply: notify assigned staff / admin team members, not the customer.
    perform public.notify_ticket_assignees (new.ticket_id, new.author_id);
  end if;

  return null;
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. Trigger registration (drop-if-exists to avoid duplicates on re-run).
-- ---------------------------------------------------------------------------
drop trigger if exists tickets_set_sla_before_insert on public.tickets;
create trigger tickets_set_sla_before_insert
before insert on public.tickets
for each row execute function public.tickets_set_sla_before_insert();

drop trigger if exists tickets_recalc_sla_before_update on public.tickets;
create trigger tickets_recalc_sla_before_update
before update on public.tickets
for each row execute function public.tickets_recalc_sla_before_update();

drop trigger if exists tickets_log_insert on public.tickets;
create trigger tickets_log_insert
after insert on public.tickets
for each row execute function public.log_ticket_creation();

drop trigger if exists tickets_log_update on public.tickets;
create trigger tickets_log_update
after update on public.tickets
for each row execute function public.log_ticket_changes();

drop trigger if exists tickets_handle_reply on public.ticket_replies;
create trigger tickets_handle_reply
after insert on public.ticket_replies
for each row execute function public.handle_new_reply();

-- ---------------------------------------------------------------------------
-- 9. Privileges: these helpers/triggers are internal (invoked by SECURITY
--    DEFINER triggers running as the owner). Revoke direct execution from all
--    non-owner roles. No table grants or RLS policies are changed.
-- ---------------------------------------------------------------------------
revoke execute on function public.notify_ticket_assignees(uuid, uuid) from public, anon, authenticated, service_role;
revoke execute on function public.log_ticket_creation() from public, anon, authenticated, service_role;
revoke execute on function public.log_ticket_changes() from public, anon, authenticated, service_role;
revoke execute on function public.tickets_set_sla_before_insert() from public, anon, authenticated, service_role;
revoke execute on function public.tickets_recalc_sla_before_update() from public, anon, authenticated, service_role;
revoke execute on function public.handle_new_reply() from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10. Notes / limitations / assumptions
-- ---------------------------------------------------------------------------
-- * first_response_at is set ONCE by the first public staff/admin reply and is
--   never auto-reset. Admin reset (if required) must be done via service_role
--   with an explicit, documented operation.
-- * SLA due dates are computed from the ACTIVE sla_rules row for the priority.
--   On INSERT they are set once; on PRIORITY CHANGE they are recalculated from
--   the new priority's active rule. If no active rule exists for a priority,
--   deadlines are left NULL/unchanged (never invented). Because the unique
--   sla_rules.priority allows only one row per priority, recalculation targets
--   that single row.
-- * first_response_due_at / resolution_due_at are trigger-computed; clients
--   cannot set them (M4 column grants). Recalculation happens in BEFORE
--   triggers, which modify NEW without requiring client column privileges.
-- * History: one row per changed tracked field per UPDATE; ticket creation is a
--   single 'ticket_created' row. actor_id is auth.uid() (NULL for system).
--   Clients cannot insert/update/delete history (no policies/grants in M4).
-- * Notifications: event-driven, one row per distinct recipient per event.
--   Internal notes never notify the customer and do not set first_response_at.
--   Unassigned/unteamed customer tickets have no direct notification on
--   creation; staff monitor the queue and assignment triggers notify the
--   assignee/team. Notifications are not hard-deduped with a unique key;
--   duplicates are avoided by firing each trigger once per event and by
--   distinct-recipient inserts.
-- * The reply AFTER INSERT trigger updates tickets.first_response_at, which
--   fires the tickets AFTER UPDATE history trigger (logging
--   first_response_at_changed) — intended SLA tracking, no recursion (the
--   history/notification triggers do not write tickets).
-- * RLS and table privileges from M4 are preserved; this migration only adds
--   DEFINER-side automation and revokes direct execution on new internals.
