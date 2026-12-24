# Service Request & Support Ticketing Portal (Project 07)

A web platform for customers to submit and track service requests, and for
staff/admins to manage, respond to, and resolve support tickets. The frontend is
built with React + TypeScript + Vite, and Supabase provides the backend
(Authentication, Postgres, Row Level Security, and private Storage).

This README documents the **current, implemented** state of the project: the
frontend workflows that are wired up, the Supabase schema/migrations/RLS/Storage
security, and setup steps.

---

## 1. Project overview and purpose

- Customers submit service requests (tickets), track status, reply, and attach files.
- Staff work a ticket queue, claim unassigned tickets, update status/priority/team, and reply publicly or as internal notes.
- Admins manage users (view), teams, categories, SLA rules, escalation rules, and view reports.
- Ticket references are generated server-side in the form `SR-YYYY-000001`.
- SLA due dates are derived from active `sla_rules` by priority.
- Ticket history and notifications are written by database triggers.
- Attachments live in a **private** Supabase Storage bucket with scoped access and short-lived signed URLs / authenticated downloads.
- Row Level Security (RLS) enforces customer/staff/admin boundaries.

### What is actually implemented (routed pages)

| Area                    | Route(s)                      | Status                                                        |
| ----------------------- | ----------------------------- | ------------------------------------------------------------- |
| Landing                 | `/`                           | Implemented                                                   |
| Login                   | `/login`                      | Implemented (real Supabase auth)                              |
| Register                | `/register`                   | Implemented (real Supabase auth; always creates a `customer`) |
| Notifications           | `/notifications`              | Implemented (any authenticated role; own rows only via RLS)   |
| Customer dashboard      | `/customer`                   | Implemented (list own tickets + create form)                  |
| Customer ticket detail  | `/customer/tickets/:ticketId` | Implemented (replies, attachments, download, reply)           |
| Staff dashboard         | `/staff`                      | Implemented (queue + filters + claim)                         |
| Staff ticket detail     | `/staff/tickets/:ticketId`    | Implemented (manage, claim, replies, attachments)             |
| Admin layout + Overview | `/admin`                      | Implemented                                                   |
| Admin users             | `/admin/users`                | Implemented (list/detail; role change is SQL-only)            |
| Admin teams             | `/admin/teams`                | Implemented (CRUD + add members)                              |
| Admin categories        | `/admin/categories`           | Implemented (CRUD + activate/deactivate)                      |
| Admin SLA rules         | `/admin/sla`                  | Implemented (edit minutes, validate, delete)                  |
| Admin escalation rules  | `/admin/escalation`           | Implemented (create/edit/activate/delete)                     |
| Admin reports           | `/admin/reports`              | Implemented (aggregates + recently created/resolved)          |

Notes:

- `src/features/tickets/Tickets.tsx` and `src/features/conversations/Conversations.tsx` are unused stubs ("Coming soon") and are **not** part of the router. They are not reachable in the app.
- **Ticket creation (tested):** self-service ticket creation via the `create_ticket` RPC (migration 8, `202612240008_create_ticket_rpc.sql`) has been successfully tested against the live Supabase project. The RPC returns the full `public.tickets` row (including `reference`), derives `customer_id` from `auth.uid()`, validates the active category and non-blank subject/description, and inserts an unassigned `normal`/`new` ticket. Existing triggers then generate and were verified to produce the ticket reference (`SR-YYYY-000001`), SLA due dates (`first_response_due_at`/`resolution_due_at`), and a `ticket_history` creation entry (`ticket_created`). An unassigned, 'not assigned to a team' ticket does not generate a direct notification on creation; relevant assignment events notify the assignee/team. Migration 8 revokes direct INSERT on `public.tickets` from `authenticated` so creation goes through the RPC.

---

## 2. Technology stack and architecture

- React 19 + TypeScript (strict typecheck via `tsc -b`).
- Vite (dev/build/preview), `@vitejs/plugin-react`, Tailwind CSS v4 (`@tailwindcss/vite`).
- React Router (declarative-route data via `createBrowserRouter`/`createRoutesFromElements`).
- Lucide React, `clsx`, `tailwind-merge` (UI utilities).
- Supabase (`@supabase/supabase-js`) — Auth, Postgres, Storage.
- No custom backend server; Supabase provides the backend. The frontend talks to Supabase directly with the publishable key and relies on RLS/Storage policies for authorization.

Architecture: a single-page React app with a role-gated layout (`AppLayout`) and nested route guards (`RequireRole`). Data fetching uses the Supabase client directly in components/hooks. Database triggers/RPCs perform server-side logic (reference generation, SLA due dates, history, notifications, claiming, authorization helpers).

Path alias: `@` maps to `src/` (see `vite.config.ts`).

---

## 3. Requirements and local installation

- Node.js (LTS) and npm
- A Supabase project (free tier is sufficient)
- (Optional) Supabase CLI for migrations/seed

### Local installation

```bash
# from the project root
npm install
```

There is no separate backend server to run; the Supabase client connects to your Supabase project.

---

## 4. Environment variables

Copy the example file and fill in your project's values:

```bash
cp .env.example .env.local
```

`.env.example` (reference only — never commit real values):

```dotenv
VITE_SUPABASE_URL=https://your-project-ref.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_publishable_key_here
```

- `VITE_SUPABASE_URL` — your project URL (Supabase Dashboard → Project Settings → API).
- `VITE_SUPABASE_PUBLISHABLE_KEY` — the **publishable/anon** key. Safe for the client because RLS/Storage policies protect data. **Never** use the `service_role` key in the frontend.

Notes:

- `.env.local` is gitignored (`.env*`); never commit secrets.
- The app validates these variables at startup and throws if missing (`src/lib/supabase.ts`).
- Vite only exposes `VITE_`-prefixed variables to the client.

---

## 5. Supabase project setup

1. Create a project at https://supabase.com (note the project reference/URL).
2. Copy the **URL** and the **publishable/anon** key into `.env.local`.
3. Apply migrations 1–8 (section 7), then (optional) run `supabase/seed.sql`.
4. Authentication: enable the Email provider (and/or others) under Authentication → Providers. Decide on email confirmation. The Register page supports the "confirm email" flow.
5. Storage: the private `ticket-attachments` bucket is created by migration 7 (10 MB, MIME allowlist). Verify under Storage → Buckets.
6. Keep the `service_role` key server-side only; do not ship it to the client.

---

## 6. Implemented features by workspace

### 6.1 Customer workspace

- **Dashboard (`/customer`)**: lists the customer's own tickets (ordered newest first) with reference, status, priority, and date; links to the ticket detail; shows an empty/error state. Includes a "Create New Ticket" form (`CreateTicketForm`).
- **Create ticket form**: selects an active category, subject, description; calls the `create_ticket` RPC (defined in migration 8). The RPC derives `customer_id` from `auth.uid()`, validates the category/inputs, and the database handles ownership, default priority (`normal`), status (`new`), reference generation, SLA deadlines, and a `ticket_created` history entry; it does not necessarily create a notification on creation (see the ticket-creation note).
- **Ticket detail (`/customer/tickets/:ticketId`)**: shows ticket details, the conversation (public replies only — internal notes are never returned), a reply box (public replies), an attachments section, and per-attachment Download.
  - Upload: owners can attach files (ticket-level). Validates type/size before upload, uploads to the private bucket, inserts metadata row-first, and shows progress/success/error states.
  - Attachments: only ticket-level (`reply_id IS NULL`) and attachments linked to **public** replies are fetched, so internal-note attachments are never retrieved by customers. RLS is a second layer.
  - Download: uses a short-lived signed URL with an authenticated-download fallback; shows loading and error messages.

### 6.2 Staff workspace

- **Dashboard (`/staff`)**: stats (accessible tickets, unassigned/claimable, assigned to me), a status-by-status summary, and a ticket queue with filters:
  - Status, Priority, Category, Assignment (All / Unassigned / Assigned to me), and a text search over reference/subject.
  - Each row links to the ticket detail and offers **Claim Ticket** for unassigned tickets via the `claim_unassigned_ticket` RPC (atomic, staff-only).
- **Ticket detail (`/staff/tickets/:ticketId`)**: shows details, SLA indicators (first response / resolution due with on-track/overdue/completed/none), management controls (status, priority, team; "Assign to me" / "Claim Ticket"), a conversation with public replies and internal notes (visually distinguished), a reply/note composer (public reply vs internal note), and an attachments section with downloads (including attachments linked to internal notes, marked as such, since staff can see them where RLS permits).

### 6.3 Admin workspace

Accessible only to `admin` (`RequireRole role="admin"`), with a sidebar layout (`AdminLayout`) and sections:

- **Overview (`/admin`)**: stat cards (total tickets, customers, staff, teams, overdue tickets, and per-status counts) plus tickets-by-status and tickets-by-priority cards with bars. Overdue = not resolved/closed and past `resolution_due_at`; errors are surfaced rather than silently shown as zero. Refresh button.
- **Users (`/admin/users`)**: paginated list of profiles (name, email, role, joined date) with search/role filter and a detail panel. Role changes are **not** available from the client (the `profiles` UPDATE grant is column-level `full_name` only); the panel explains that role changes require trusted SQL/service_role.
- **Teams (`/admin/teams`)**: create/edit/delete teams and add staff members to teams (staff/admin users), with confirmations. Note: `teams` has no active/inactive column, and the current UI does not remove a team membership once added.
- **Categories (`/admin/categories`)**: create/edit categories, activate/deactivate, delete (with a guard message if referenced by tickets). `categories.name` is unique.
- **SLA Rules (`/admin/sla`)**: edit first-response/resolution minutes (validated as positive integers) and active flag; delete. One row per priority (`priority` is unique). Priorities are low/normal/high/urgent.
- **Escalation Rules (`/admin/escalation`)**: create/edit/activate-deactivate/delete rules with name, priority (low/normal/high/urgent), minutes before escalation, and target team (from real teams). `priority` is nullable in the schema; the form defaults to `normal`.
- **Reports (`/admin/reports`)**: summary (tickets loaded, resolved count derived from `ticket_history`, created > 30 days ago), counts by status and by priority, recently created, and recently resolved. Resolved is derived from `ticket_history` `status_changed` entries whose new value is `resolved`, because tickets have no `resolved_at` column.

---

## 7. Ticket lifecycle, references, status/priority, and SLA

- **Reference generation**: a `BEFORE INSERT` trigger (`set_ticket_reference`) calls the internal `next_ticket_reference()` function, which atomically increments a per-year counter (`ticket_reference_counters`) and returns `SR-YYYY-000001` (zero-padded to 6). Clients must not supply `reference`.
- **Status**: one of `new`, `open`, `in_progress`, `waiting_for_customer`, `waiting_for_staff`, `resolved`, `closed`.
- **Priority**: one of `low`, `normal`, `high`, `urgent`.
- **SLA due dates**: on insert, a trigger computes `first_response_due_at` and `resolution_due_at` from the active `sla_rules` row for the ticket priority (NULL if no active rule). On priority change, both are recalculated from the new priority's active rule. `first_response_at` is set once by the first public staff/admin reply.
- **History**: `ticket_history` is written by triggers — creation (`ticket_created`) and per-field updates (`status_changed`, `priority_changed`, `assigned_to_changed`, `team_id_changed`, due-date changes, `first_response_at_changed`).
- **Notifications**: `notify_ticket_assignees` notifies assignees/team on creation/assignment; `log_ticket_changes` notifies the customer on status changes to waiting-for-customer/resolved/closed; `handle_new_reply` notifies the customer on a public staff reply and staff on a customer reply (internal notes notify no one).

### Escalation rules

`escalation_rules` store name, priority (nullable), `minutes_before_escalation`, `escalate_to_team_id`, and active flag. The app lets admins create/edit/activate/deactivate/delete them. Note: escalation is **data/config only** — there is no automated background escalation job in the frontend or database; rules are configurable data for future/automated processes.

---

## 8. Conversations, public replies and internal notes

- Replies live in `ticket_replies` (`id, ticket_id, author_id, message, is_internal_note, created_at`).
- Customers see only public replies on their ticket; staff see public replies and, where they have access, internal notes.
- Internal notes are visually distinguished in staff UIs (e.g., a purple "Internal note" badge) and are never exposed to customers (RLS: `can_view_ticket_reply` excludes internal replies for customers; attachments linked to internal notes are excluded from the customer attachment query).
- Replies are immutable from the client (no UPDATE/DELETE policies); new replies are inserted with `author_id = auth.uid()`.

---

## 9. Attachments and secure downloads

- **Table** `ticket_attachments` (`id, ticket_id, reply_id nullable, uploaded_by, file_name, storage_path unique, mime_type, file_size, created_at`). There is **no** `is_internal` column: internal-note status is derived from `reply_id → ticket_replies.is_internal_note`; `reply_id NULL` = ticket-level (public).
- **Storage**: private bucket `ticket-attachments` (not public, 10 MB, MIME allowlist: PDF, JPEG, PNG, WEBP, plain text). Object path convention is `{ticket_id}/{filename}` enforced by a CHECK constraint. Row-first flow: insert the `ticket_attachments` metadata row, then upload the object (the Storage INSERT policy requires the matching row and the caller as uploader with create rights).
- **Uploads**: client validates MIME/size before upload; no service-role key is used; authorization relies on RLS/Storage policies. On file-upload failure, the app attempts to delete the metadata row and reports clearly if that cleanup is blocked (clients have no DELETE policy on `ticket_attachments`).
- **Downloads**: customer and staff UIs use a short-lived signed URL (`createSignedUrl`) with an authenticated `download()` fallback; both are authorized via Storage policies (`can_view_attachment`). The bucket is never made public. Internal-note attachments are not downloadable by customers (excluded by the customer query and by `can_view_attachment`).
- **Customer visibility scoping**: the customer query fetches only `reply_id IS NULL` or `reply_id IN (public reply ids)`, so internal-note attachment metadata is never retrieved by customers.

---

## 10. Notifications and ticket history

- **Notifications** (`notifications`: `id, user_id, ticket_id, title, message, is_read, created_at`) are created by server-side triggers (not client inserts). Users read only their own (RLS `notifications_select_own`); marking read updates only `is_read` (column-level grant).
- **Notifications UI**: a shared context provider (`NotificationsProvider`) feeds both the navigation bell (with unread count) and the `/notifications` page. The page lists title/message/creation date, marks items read on open, supports "Mark all as read", and links to the relevant ticket (staff → `/staff/tickets/:id`, customer → `/customer/tickets/:id`; admins see no ticket link). State is shared so the badge and list stay synchronized; failed updates roll back the count. The provider updates live via a Supabase Realtime channel on `public.notifications` filtered to the signed-in `user_id`, plus a polling fallback (while the tab is visible) and refetch on window focus/visibility/reconnect, so new notifications appear without a manual refresh.
- **Ticket history** (`ticket_history`: `id, ticket_id, actor_id, action, old_value, new_value, created_at`) is the audit trail, written by triggers. Staff can view history on a ticket; reports derive "resolved" from `status_changed` history entries.

---

## 11. Authentication and role-based access

- Auth is real Supabase Auth via `AuthContext` (`signIn`, `signUp`, `signOut`, profile loading). `/login` and `/register` are implemented.
- Registration always creates a `profiles` row with `role = 'customer'` via the `handle_new_user` trigger (ignores any role in metadata). There is no way to choose a role at signup.
- Route guards: `RequireRole` redirects to the role's dashboard when a route's role doesn't match. `/notifications` is available to any authenticated user (RLS limits rows to their own).
- Roles: `customer`, `staff`, `admin`.
- **Role changes are not self-service.** The `profiles` UPDATE grant is column-level (`full_name` only) and the update policy is `id = auth.uid()`, so a client cannot change its own or another user's role. Promotion requires the SQL Editor or a `service_role`/trusted server process using a verified user UUID (see section 13). The admin Users panel documents this.
- First admin/staff bootstrap: create the account via Auth (or dashboard), verify identity out-of-band, then promote by verified UUID with SQL (example in section 13).

---

## 12. Database schema and relationships

Core tables (all with RLS enabled; policies in migration 4):

- `profiles` (`id` → auth.users, `full_name`, `email`, `role` check customer/staff/admin, `created_at`, `updated_at`). Extends `auth.users`; signup trigger inserts a row.
- `teams` (`id`, `name`, `description`, `created_at`). No active flag.
- `team_members` (`id`, `team_id` → teams, `user_id` → profiles, `created_at`, unique `(team_id, user_id)`).
- `categories` (`id`, `name` unique, `description`, `is_active`, `created_at`).
- `tickets` (`id`, `reference` unique, `customer_id` → profiles, `category_id` → categories, `subject`, `description`, `priority` check, `status` check, `assigned_to` → profiles null, `team_id` → teams null, `due_at`, `first_response_at`, `first_response_due_at`, `resolution_due_at`, `created_at`, `updated_at`).
- `ticket_replies` (`id`, `ticket_id`, `author_id` null, `message`, `is_internal_note`, `created_at`, unique `(id, ticket_id)`).
- `ticket_attachments` (`id`, `ticket_id`, `reply_id` nullable, `uploaded_by` null, `file_name`, `storage_path` unique, `mime_type`, `file_size`, `created_at`; composite FK `(reply_id, ticket_id) → ticket_replies(id, ticket_id)` with `on delete set null (reply_id)`).
- `ticket_history` (`id`, `ticket_id` restrict, `actor_id` null, `action`, `old_value` jsonb, `new_value` jsonb, `created_at`).
- `notifications` (`id`, `user_id` → profiles, `ticket_id` null, `title`, `message`, `is_read`, `created_at`).
- `sla_rules` (`id`, `priority` unique check low/normal/high/urgent, `first_response_minutes` > 0, `resolution_minutes` > 0, `is_active`, `created_at`, `updated_at`).
- `escalation_rules` (`id`, `name`, `priority` nullable check low/normal/high/urgent, `minutes_before_escalation` > 0, `escalate_to_team_id` → teams null, `is_active`, `created_at`, `updated_at`).
- `ticket_reference_counters` (`year` int primary key, `last_value` bigint) — internal; no API access.

Key relationships: `tickets.customer_id → profiles`, `tickets.category_id → categories`, `tickets.assigned_to → profiles`, `tickets.team_id → teams`; `ticket_replies.ticket_id → tickets`; `ticket_attachments.ticket_id → tickets` and `reply_id → ticket_replies` (composite, same ticket); `notifications.user_id → profiles`, `notifications.ticket_id → tickets`; `escalation_rules.escalate_to_team_id → teams`.

Helpers/RPCs (defined in migrations 2/4/5/6/8): `next_ticket_reference`, `set_ticket_reference`, `handle_new_user`, `set_updated_at`, `is_admin`, `is_staff`, `is_team_member`, `can_access_ticket`, `can_access_staff_ticket`, `can_view_unassigned_queue_ticket`, `can_view_ticket_reply`, `can_create_reply`, `can_view_attachment`, `can_create_attachment`, `can_modify_ticket_assignment`, `validate_ticket_assignment`, `notify_ticket_assignees`, `log_ticket_creation`, `log_ticket_changes`, `handle_new_reply`, `claim_unassigned_ticket`, `create_ticket`, plus SLA/automation trigger functions.

---

## 13. Supabase setup, migrations, seed, and role management

### Migrations (apply in order; each builds on the previous)

1. `202612210001_initial_schema.sql` — core tables (profiles, teams, team_members, categories, tickets) + RLS enabled.
2. `202612210002_database_functions.sql` — reference counter/generation, signup profile trigger (`role=customer`), `updated_at` triggers.
3. `202612210003_remaining_tables.sql` — replies, attachments, history, notifications, SLA/escalation rules, SLA due-date columns, indexes, RLS enablement.
4. `202612210004_rls_policies.sql` — RLS policies for all tables, authorization helpers, column-level grants, admin bootstrap notes.
5. `202612210005_ticket_automation.sql` — automation triggers, SLA due-date calculation, history, notifications.
6. `202612210006_staff_queue_claiming.sql` — queue-view helper, atomic `claim_unassigned_ticket`, assignment validation.
7. `202612210007_storage_security.sql` — private `ticket-attachments` bucket, path validation, storage policies, non-exposed `private` authorization helper.
8. `202612240008_create_ticket_rpc.sql` — `public.create_ticket(uuid, text, text)` SECURITY DEFINER RPC for self-service ticket creation (customer_id from `auth.uid()`, validates active category + non-blank subject/description, inserts unassigned `normal`/`new` ticket, `RETURNS public.tickets`, i.e. the full row incl. `reference`; triggers handle reference/SLA/history/notifications; execute granted to `authenticated` only). It also revokes direct INSERT on `public.tickets` from `authenticated` (full and column-level), so ticket creation goes through this RPC.

Apply via the Supabase CLI (`supabase db push` against a linked/project, or `supabase db reset` on a local stack) or run each file in the SQL Editor in order.

### Seed data (`supabase/seed.sql`)

Run after migrations 1–8 with a privileged role (SQL Editor / service_role). It is idempotent and inserts **reference data only**:

- Teams: IT Support, Technical Support, Billing & Accounts.
- Categories: Account Access, Technical Issue, Billing, General Inquiry (all active).
- SLA rules (one per priority): low 240/1440, normal 120/720, high 60/240, urgent 15/120 (first response/resolution minutes).
- Escalation rules: examples targeting those teams.

It does **not** create auth users, profiles, tickets, or memberships. Re-running is safe (upsert/NOT EXISTS guards). Do not run it as an end-user `authenticated` session.

### Creating accounts and promoting roles (trusted SQL)

Accounts are created through Supabase Auth (Dashboard → Authentication → Users, or the `/register` form, which always yields a `customer` profile). The first admin/staff are then promoted using **independently verified user UUIDs** in the SQL Editor (or `service_role`), never by public signup:

```sql
-- promote the first admin (replace with a verified UUID)
update public.profiles set role = 'admin' where id = '<verified-uuid>';

-- promote a staff member
update public.profiles set role = 'staff' where id = '<verified-staff-uuid>';

-- verify
select id, email, role from public.profiles where id in ('<verified-uuid>', '<verified-staff-uuid>');
```

Add staff to teams (admin-only via RLS; idempotent):

```sql
insert into public.team_members (team_id, user_id)
values ('<team-uuid>', '<staff-user-uuid>')
on conflict (team_id, user_id) do nothing;
```

Verify the first admin deliberately (create, verify, promote by UUID), never promote via public signup, and do not use email-based matching for promotions.

---

## 14. Local development, build, and lint

Based on `package.json` scripts:

```bash
# install dependencies
npm install

# start the dev server (Vite default http://localhost:5173)
npm run dev

# type-check (tsc -b) and production build
npm run build

# lint the project (eslint .)
npm run lint

# preview the production build
npm run preview
```

- `npm run build` = `tsc -b && vite build`.
- Ensure `.env.local` exists with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`; the dev server errors clearly if they are missing.
- `.env.local` must not be committed.

---

## 15. Security implementation

- **Row Level Security**: enabled on all tenant tables; policies enforce customer/staff/admin boundaries. Customers access only their own tickets/replies/attachments/notifications; staff access assigned/team tickets (and can view the unassigned queue and claim atomically); admins access all. `profiles` updates are column-limited (`full_name`) and owner-only, preventing client role escalation.
- **Access boundaries** (helpers): `can_access_ticket`, `can_access_staff_ticket` (assigned/team/admin), `can_view_unassigned_queue_ticket` (staff view-only of unassigned), `can_view_ticket_reply`/`can_create_reply`, `can_view_attachment`/`can_create_attachment`, `can_modify_ticket_assignment`, `is_admin`/`is_staff`/`is_team_member`. RLS and column grants are the enforcement; clients cannot bypass them.
- **Private Storage bucket** `ticket-attachments` (`public = false`, 10 MB, MIME allowlist) with scoped `storage.objects` policies; objects bound to `ticket_attachments` rows (row-first upload), paths constrained to `{ticket_id}/{filename}`, and the authorization helper in a non-exposed `private` schema. No public URLs.
- **Internal-note privacy**: customers cannot see internal replies or attachments linked to them (RLS + the customer attachment query scoping). Staff see internal notes/attachments only where they have staff-ticket access (unclaimed tickets are viewable in the queue but not staff-modifiable/operable per M6).
- **Safe role management**: no role selection at signup; promotion via SQL/`service_role` with verified UUIDs; the admin Users panel surfaces this rather than exposing a role-change control.
- **Secret handling**: never commit the `service_role` key or real credentials; use the publishable/anon key client-side; keep `service_role` server-side only. `.env.local` is gitignored.
- **Server-side writes**: ticket references, history, and notifications are written by triggers/RPCs, not client inserts; SLA due dates are trigger-computed. Clients cannot set protected columns (column grants).
- `supabase/seed.sql` is reference data only and does not weaken policies; run it with a privileged maintenance role.

---

## 16. Testing and verified workflows

There is no automated test suite in `package.json`. Verification is via `npm run build` (tsc + vite) and `npm run lint`, plus manual workflows against a Supabase project. Verified/covered workflows (given a seeded schema and real accounts):

- Sign up / log in / log out; new accounts land as `customer` and are redirected to `/customer`.
- Customer: list own tickets; open a ticket; reply publicly; view attachments and download them (signed URL/download fallback); upload own files (validated).
- Staff: view the queue with filters/search; claim an unassigned ticket (`claim_unassigned_ticket`); open a ticket; change status/priority/team; assign to self; reply publicly or as an internal note; view/download attachments (including internal-note attachments where permitted).
- Admin: view overview stats; list users (read-only for roles); manage teams/categories/SLA/escalation rules; view reports (including resolved derived from history).
- Notifications: bell unread count and `/notifications` list; mark individual/all read; badge and list stay in sync; new notifications appear without a manual refresh (Realtime, with polling/focus-reconnect fallback); own-rows-only via RLS.
- Security checks: role change via client is rejected/not exposed; internal attachments not returned to customers; downloads require authorization; bucket remains private.
- Ticket creation (tested against the live Supabase project): submitting the customer "Create ticket" form inserts an unassigned `normal`/`new` ticket owned by `auth.uid()`; the server-generated `reference` (`SR-YYYY-000001`), SLA due dates (`first_response_due_at`/`resolution_due_at`), and a `ticket_history` creation entry (`ticket_created`) are produced by triggers. No direct notification is generated for an unassigned and 'not assigned to a team' customer ticket on creation; staff monitor the unassigned queue, and assignment events notify the relevant assignee/team. The RPC returns the full `public.tickets` row. See the "Ticket creation (tested)" note and migration 8.

Manual end-to-end ticket creation uses migration 8's `create_ticket` RPC (which must be applied). It has been successfully tested against the live Supabase project; the reference generation, SLA deadline calculation,
and `ticket_created` history entry were verified. An unassigned, 'not assigned to a team' ticket creates no direct notification on
creation; assignment events notify the assignee/team.

---

## 17. Project structure and important directories

```
service-request-portal/
├── src/
│   ├── main.tsx / App.tsx / App.css / index.css
│   ├── routes/router.tsx            # route table + role guards
│   ├── context/AuthContext.tsx      # session/profile/signIn/signUp/signOut
│   ├── context/NotificationsContext.tsx / NotificationsProvider.tsx
│   ├── hooks/useNotifications.ts
│   ├── lib/supabase.ts / attachments.ts / utils.ts
│   ├── types/index.ts
│   ├── components/
│   │   ├── layout/AppLayout.tsx     # nav + bell + sign out
│   │   ├── protected/RequireRole.tsx, AuthLoading.tsx
│   │   ├── shared/Landing.tsx
│   │   └── ui/Button.tsx
│   └── features/
│       ├── auth/Login.tsx, Register.tsx
│       ├── dashboard/CustomerDashboard.tsx
│       ├── tickets/TicketDetails.tsx, CreateTicketForm.tsx, Tickets.tsx (stub, unrouted)
│       ├── staff/StaffDashboard.tsx, StaffTicketDetails.tsx
│       ├── admin/ (AdminLayout, AdminDashboard, UsersManagement, TeamsManagement,
│       │           CategoriesManagement, SlaRulesManagement, EscalationRulesManagement,
│       │           Reports, adminUi.tsx, adminList.ts)
│       ├── notifications/Notifications.tsx
│       └── conversations/Conversations.tsx (stub, unrouted)
├── supabase/
│   ├── migrations/202612210001 … 202612210007, 202612240008
│   └── seed.sql
├── .env.example / .env.local (gitignored)
├── package.json, vite.config.ts, tsconfig*.json, eslint.config.js
```

---

## 18. Known limitations and manual setup requirements

- **Migration 8 must be applied**: the customer "Create ticket" form calls `create_ticket`, defined in `202612240008_create_ticket_rpc.sql` (returns the full `public.tickets` row; revokes direct INSERT on `public.tickets` from `authenticated`). If that migration has not been applied to your Supabase project, submissions fail. Apply migrations 1–8 in order. Ticket creation has been tested against the live project; see the "Ticket creation (tested)" note above.
- **No automated escalation job**: escalation rules are configurable data only; there is no background/scheduled escalation logic.
- **No email notifications**: notifications are in-app only (bell/page). There is no email/SMTP sending in the app; Supabase email/invite delivery (if used) is a dashboard/SMTP setting, not app functionality.
- **Realtime publication**: instant notifications require `public.notifications` to be added to the `supabase_realtime` publication. This was applied manually in the tested Supabase project via:
  ```sql
  ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  ```
  Without it, the provider still falls back to polling (while the tab is visible) and refetch on focus/reconnect, so new notifications appear within roughly 60s rather than instantly.
- **Role changes**: not available in the UI; require SQL/`service_role` with a verified UUID.
- **Seed has no users/tickets**: create real accounts and data manually/dashboard after migrations/seed.
- **Attachments cleanup**: clients cannot delete `ticket_attachments` rows (no DELETE policy); if a file upload fails after metadata insert, the metadata row may remain and must be cleaned via a privileged path. (Best-effort client cleanup is attempted.)
- **Manual steps still required**: create/configure the Supabase project and `.env.local`; configure Auth providers/email confirmation; apply migrations 1–8; optionally run seed; create users and promote the first admin/staff by verified UUID; add staff to teams; verify the private bucket and Storage policies; ensure `public.notifications` is in the `supabase_realtime` publication for instant notifications.
