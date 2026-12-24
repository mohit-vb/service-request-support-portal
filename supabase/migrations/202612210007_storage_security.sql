-- Project 07: Service Request & Support Ticket Portal
-- Migration 7: private storage bucket + storage access policies for ticket
-- attachments. Builds on migrations 1-6. Source of truth:
--   public.ticket_attachments(id, ticket_id, reply_id [nullable], uploaded_by,
--     file_name, storage_path [unique], mime_type, file_size, created_at)
--   There is NO is_internal column on ticket_attachments. Internal-note status
--   is derived from reply_id -> ticket_replies.is_internal_note (reply_id NULL
--   = ticket-level / public), consistent with M4's
--   can_view_attachment/can_create_attachment helpers.
--   Existing helpers (M4): can_view_attachment(ticket_id, reply_id),
--     can_create_attachment(ticket_id, reply_id), can_access_staff_ticket(uuid).
--
-- This migration:
--   * creates the private 'ticket-attachments' bucket (10 MB, MIME allowlist);
--   * moves the BOOLEAN authorization helper into a non-exposed `private`
--     schema (not reachable via PostgREST RPC; USAGE/EXECUTE granted to
--     authenticated only), and updates all four storage.objects policies to
--     call `private.storage_object_authorized(...)`;
--   * adds a CHECK constraint tying storage_path to the row's ticket_id and
--     forbidding traversal/malformed paths (prefix = ticket_id, single slash,
--     non-empty filename via explicit length > 0, filename not '.'/'..');
--   * adds storage.objects policies: SELECT (visibility), INSERT (row exists and
--     caller is the uploader with create rights), UPDATE (original uploader only
--     -> no unauthorized overwrite), DELETE (uploader or authorized staff/admin).
--
-- Upload flow is row-first: insert the ticket_attachments row (with its
-- storage_path) via the API, THEN upload the file to that path. The storage
-- INSERT policy requires the matching row to exist and the caller to be the
-- uploader with create rights, so an object cannot be created without a
-- corresponding, authorized attachment record.
--
-- No seed data; no frontend changes; no SQL executed. Migrations 1-6 untouched.

-- ---------------------------------------------------------------------------
-- 1. Private bucket (idempotent).
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ticket-attachments',
  'ticket-attachments',
  false,                       -- private: no public URLs
  10485760,                    -- 10 MB
  array['application/pdf','image/jpeg','image/png','image/webp','text/plain']
)
on conflict (id) do update
  set public = false,
      file_size_limit = 10485760,
      allowed_mime_types = array['application/pdf','image/jpeg','image/png','image/webp','text/plain'];

-- ---------------------------------------------------------------------------
-- 2. Authorization helper (BOOLEAN only) in a NON-exposed schema.
--    Created in schema `private` (not part of PostgREST's exposed schemas and
--    not reachable via the public RPC endpoint). SECURITY DEFINER so it can
--    resolve the attachment record and apply the M4 visibility helpers without
--    exposing any metadata to callers. Returns false when no matching record
--    exists or the caller is not authorized for the requested operation.
--    Never returns attachment/ticket/reply/uploader data.
--    Operations:
--      SELECT -> can_view_attachment(ticket_id, reply_id)
--      INSERT -> uploaded_by = auth.uid() AND can_create_attachment(...)
--      UPDATE -> uploaded_by = auth.uid() AND the path still maps to a record
--                owned by the caller (re-resolve to prevent path swapping)
--      DELETE -> uploader OR (staff/admin with staff-ticket access)
--    Any other/missing operation -> false.
--    Referenced objects are schema-qualified (public.* / auth.uid()).
-- ---------------------------------------------------------------------------
create schema if not exists private;

-- Keep the private schema out of public reach: no USAGE for public/anon/
-- service_role; only authenticated needs USAGE (storage policies evaluate as
-- authenticated and must resolve the helper). Revoke function EXECUTE from
-- PUBLIC/anon/service_role; grant EXECUTE to authenticated so policies can call
-- it. Do not create any public wrapper or metadata-returning function.
revoke all on schema private from public, anon, service_role;
grant usage on schema private to authenticated;

create or replace function private.storage_object_authorized(
  p_object_name text,
  p_operation text
)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public, pg_temp
as $$
declare
  v_record record;
begin
  select ta.id, ta.ticket_id, ta.reply_id, ta.uploaded_by
    into v_record
  from public.ticket_attachments ta
  where ta.storage_path = p_object_name;

  if not found then
    return false;
  end if;

  if p_operation is null then
    return false;
  end if;

  if p_operation = 'SELECT' then
    return public.can_view_attachment(v_record.ticket_id, v_record.reply_id);
  elsif p_operation = 'INSERT' then
    return v_record.uploaded_by = auth.uid()
       and public.can_create_attachment(v_record.ticket_id, v_record.reply_id);
  elsif p_operation = 'UPDATE' then
    -- Overwrite only by the original uploader, who must also be authorized to
    -- create an attachment on this ticket/reply, and the path must still map to
    -- a record belonging to the caller (re-resolve to prevent path swapping).
    return v_record.uploaded_by = auth.uid()
       and public.can_create_attachment(v_record.ticket_id, v_record.reply_id)
       and exists (
         select 1
         from public.ticket_attachments ta2
         where ta2.storage_path = p_object_name
           and ta2.uploaded_by = auth.uid()
       );
  elsif p_operation = 'DELETE' then
    return v_record.uploaded_by = auth.uid()
       or (
         (public.is_staff() or public.is_admin())
         and public.can_access_staff_ticket(v_record.ticket_id)
       );
  end if;

  return false;
end;
$$;

-- Remove any previously public-exposed copy (if the earlier definition existed),
-- then lock down the private helper: no PUBLIC/anon/service_role execute.
drop function if exists public.storage_object_authorized(text, text);
revoke execute on function private.storage_object_authorized(text, text) from public, anon, service_role;
grant execute on function private.storage_object_authorized(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Constrain storage_path to "{ticket_id}/{filename}" where the prefix is
--    exactly the row's ticket_id (canonical lowercase uuid text), there is
--    exactly one slash (no additional path separators), the filename portion is
--    non-empty (explicit length > 0), and it is not '.'/'..'. This prevents
--    traversal, cross-ticket references, and empty filenames.
--    (Drop-if-exists then re-add so the tightened definition always applies.)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.ticket_attachments'::regclass
      and conname = 'ticket_attachments_storage_path_ticket_format'
  ) then
    alter table public.ticket_attachments
      drop constraint ticket_attachments_storage_path_ticket_format;
  end if;

  alter table public.ticket_attachments
    add constraint ticket_attachments_storage_path_ticket_format
    check (
      storage_path like ticket_id::text || '/%'
      and storage_path not like '%/%/%'
      and length(split_part(storage_path, '/', 2)) > 0
      and split_part(storage_path, '/', 2) not in ('.', '..')
    );
end $$;

-- ---------------------------------------------------------------------------
-- 4. Storage object policies (bucket-scoped, no USING(true)/WITH CHECK(true)).
-- ---------------------------------------------------------------------------

-- 4a. DOWNLOAD: use the authorization helper (SELECT -> can_view_attachment).
--     Internal-note attachments are excluded for customers; no record -> false.
drop policy if exists storage_objects_select on storage.objects;
create policy storage_objects_select on storage.objects
for select to authenticated
using (
  bucket_id = 'ticket-attachments'
  and private.storage_object_authorized(storage.objects.name, 'SELECT')
);

-- 4b. UPLOAD: use the authorization helper (INSERT -> uploader = auth.uid()
--     AND can_create_attachment). Row-first flow required; no metadata returned.
drop policy if exists storage_objects_insert on storage.objects;
create policy storage_objects_insert on storage.objects
for insert to authenticated
with check (
  bucket_id = 'ticket-attachments'
  and private.storage_object_authorized(storage.objects.name, 'INSERT')
);

-- 4c. OVERWRITE: use the authorization helper (UPDATE -> uploader = auth.uid()
--     AND the path still maps to an authorized record owned by the caller).
drop policy if exists storage_objects_update on storage.objects;
create policy storage_objects_update on storage.objects
for update to authenticated
using (
  bucket_id = 'ticket-attachments'
  and private.storage_object_authorized(storage.objects.name, 'UPDATE')
)
with check (
  bucket_id = 'ticket-attachments'
  and private.storage_object_authorized(storage.objects.name, 'UPDATE')
);

-- 4d. DELETE: use the authorization helper (DELETE -> uploader OR authorized
--     staff/admin with staff-ticket access). Customers cannot delete
--     staff-uploaded or internal-note attachments.
drop policy if exists storage_objects_delete on storage.objects;
create policy storage_objects_delete on storage.objects
for delete to authenticated
using (
  bucket_id = 'ticket-attachments'
  and private.storage_object_authorized(storage.objects.name, 'DELETE')
);

-- ---------------------------------------------------------------------------
-- 5. Notes / limitations / assumptions
-- ---------------------------------------------------------------------------
-- * Bucket is private (public=false); no public URLs. 10 MB cap and MIME
--   allowlist are enforced by the bucket. Storage enforces the MIME/size on
--   upload; the DB also records mime_type/file_size on the attachment row.
-- * Path convention: {ticket_id}/{unique_filename}. The CHECK constraint forces
--   the prefix to equal the row's ticket_id (canonical lowercase uuid text) and
--   allows exactly one slash with a non-dot/non-dotdot filename, blocking
--   traversal and cross-ticket paths. The app must generate the filename safely
--   and use the ticket_id text form.
-- * Row-first upload: the ticket_attachments row must exist before the object.
--   The INSERT storage policy requires a matching row where uploaded_by = the
--   caller and can_create_attachment is true, so an object cannot be created
--   without an authorized, matching attachment record. Objects without a record
--   (or records without objects) can be orphaned only by server-side/service
--   operations; client flows keep them paired.
-- * Authorization binds storage objects to the ticket_attachments record (and
--   via it to the ticket/reply), not to storage.objects.owner, so the DB record
--   is the source of truth. Internal-note files are not downloadable by
--   customers because can_view_attachment excludes internal replies for them;
--   staff/admin need can_access_staff_ticket (assigned/team/admin; NOT unclaimed
--   per M6), so unclaimed-ticket attachments are not staff-accessible.
-- * UPDATE is restricted to the original uploader to prevent unauthorized
--   overwriting; staff/admin cannot overwrite another user's object. DELETE is
--   allowed to the uploader or authorized staff/admin (assigned/team/admin).
-- * Assumes Supabase's default storage.objects RLS + the authenticated role's
--   storage privileges are in place; these policies add the authorization
--   layer. Assumes the app uses the 'ticket-attachments' bucket and the
--   {ticket_id}/{filename} convention. No seed data; no frontend changes.
-- * The authorization helper lives in schema `private` (not exposed via
--   PostgREST; USAGE/EXECUTE granted to authenticated only, revoked from
--   public/anon/service_role), so storage policies can invoke it internally
--   but users cannot call it through the public RPC endpoint. It returns only
--   BOOLEAN and never attachment/ticket metadata.
-- * The path CHECK was replaced (drop-if-exists then re-add) with an explicit
--   filename length > 0 in addition to the existing prefix/slash/dot checks.
--   Applying it assumes no pre-existing ticket_attachments rows violate the
--   tightened check (e.g., empty filenames); if any exist, they should be
--   cleaned up before/at apply so the constraint can be added.
