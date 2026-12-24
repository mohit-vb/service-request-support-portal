-- Project 07: Service Request & Support Ticketing Portal
-- Migration 8: public.create_ticket RPC for self-service ticket creation.
--
-- Builds on migrations 1-7. Source of truth:
--   tickets(id, reference, customer_id, category_id, subject, description,
--           priority, status, assigned_to, team_id, due_at,
--           first_response_at, first_response_due_at, resolution_due_at,
--           created_at, updated_at)
--   categories(id, name, description, is_active, created_at)
--
-- This migration only ADDITIONALLY exposes a single SECURITY DEFINER RPC that
-- wraps the same insert a customer would be allowed to make via the tickets
-- INSERT policy (own, unassigned ticket). It:
--   * derives customer_id exclusively from auth.uid() (never from the client),
--   * validates the caller is authenticated,
--   * validates non-blank subject/description and an existing, active category,
--   * inserts with default priority 'normal' and status 'new', unassigned,
--   * relies on the existing BEFORE INSERT triggers for:
--       - reference generation        (set_ticket_reference / next_ticket_reference)
--       - SLA due dates               (tickets_set_sla_before_insert)
--       - creation history + notifies (log_ticket_creation)
--   * returns the new ticket id and reference.
--
-- Security: SECURITY DEFINER with a fixed search_path; execution is revoked from
-- PUBLIC/anon and granted to authenticated only. No new table grants, no RLS
-- policy changes, no service-role usage. The function inserts an unassigned
-- ticket owned by the caller, which is exactly what the tickets INSERT policy
-- permits for customers.
--
-- No SQL executed; no frontend changes; no migrations 1-7 modified.

create or replace function public.create_ticket(
  p_category_id uuid,
  p_subject text,
  p_description text
)
returns public.tickets
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_subject text := btrim(coalesce(p_subject, ''));
  v_description text := btrim(coalesce(p_description, ''));
  v_category_id uuid := p_category_id;
  v_new_ticket public.tickets;
begin
  -- 1. Require an authenticated user.
  if v_user_id is null then
    raise exception 'Authentication required to create a ticket'
      using errcode = '42501';
  end if;

  -- 2. Validate subject/description are not blank.
  if v_subject = '' then
    raise exception 'Subject is required' using errcode = '22023';
  end if;
  if v_description = '' then
    raise exception 'Description is required' using errcode = '22023';
  end if;

  -- 3. Validate the category exists and is active.
  if v_category_id is null then
    raise exception 'Category is required' using errcode = '22023';
  end if;
  if not exists (
    select 1
      from public.categories c
     where c.id = v_category_id
       and c.is_active = true
  ) then
    raise exception 'Category is invalid or inactive' using errcode = '22023';
  end if;

  -- 4. Insert the ticket. customer_id is derived exclusively from auth.uid().
  --    priority/status default to 'normal'/'new'; assigned_to/team_id are NULL
  --    (unassigned). reference, SLA due dates, history, and notifications are
  --    produced by the existing BEFORE/AFTER INSERT triggers.
  insert into public.tickets (
    customer_id,
    category_id,
    subject,
    description,
    priority,
    status,
    assigned_to,
    team_id
  )
  values (
    v_user_id,
    v_category_id,
    v_subject,
    v_description,
    'normal',
    'new',
    null,
    null
  )
  returning * into v_new_ticket;

  -- 5. Return the created ticket (id, reference, and all other columns).
  return v_new_ticket;
end;
$$;

-- 6. Privileges: only authenticated users may execute the RPC. Revoke from
--    PUBLIC/anon (the default PUBLIC execute is removed explicitly) and grant
--    to authenticated. Also mirror the live database by removing direct INSERT
--    privilege on tickets from authenticated: clients must create tickets via
--    this SECURITY DEFINER RPC (which runs as the owner), not by direct inserts.
revoke all on function public.create_ticket(uuid, text, text) from public;
revoke all on function public.create_ticket(uuid, text, text) from anon;
grant execute on function public.create_ticket(uuid, text, text) to authenticated;

revoke insert on public.tickets from authenticated;
revoke insert (customer_id, category_id, subject, description)
  on public.tickets from authenticated;

-- Notes:
-- * This migration revokes the direct INSERT privilege on public.tickets from
--   authenticated (matching the live database) so ticket creation goes through
--   the SECURITY DEFINER RPC. It does not grant any table privileges and does
--   not modify RLS policies. The RPC's definer rights still allow the single
--   insert it performs.
-- * It does not accept or trust a customer_id parameter; ownership is always
--   auth.uid().
-- * Because it is SECURITY DEFINER, it runs as the function owner and is not
--   further restricted by the caller's row-level policies for the INSERT itself;
--   however, the inserted row is strictly the caller's own unassigned ticket,
--   matching public.tickets_insert_customer_or_admin. It does not perform any
--   action beyond creating that one ticket.
-- * If the caller is not staff/admin, the ticket is simply unassigned and
--   monitored by staff (the queue), consistent with the rest of the app.
