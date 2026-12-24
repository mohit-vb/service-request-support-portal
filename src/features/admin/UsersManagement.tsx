import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import type { Profile } from '@/types'
import {
  Card,
  Badge,
  Loading,
  ErrorState,
  EmptyState,
  Pagination,
} from './adminUi'

const PAGE_SIZE = 100

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  try {
    return new Date(value).toLocaleDateString()
  } catch {
    return value
  }
}

export default function UsersManagement() {
  const [rows, setRows] = useState<Profile[]>([])
  const [page, setPage] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState<string>('all')
  const [selected, setSelected] = useState<Profile | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      setLoading(true)
      setError(null)
      const from = page * PAGE_SIZE
      const to = from + PAGE_SIZE - 1
      try {
        const { data, error: fetchError } = await supabase
          .from('profiles')
          .select('id, full_name, email, role, created_at, updated_at')
          .order('created_at', { ascending: false })
          .range(from, to)
        if (cancelled) return
        setRows((data ?? []) as Profile[])
        setError(fetchError?.message ?? null)
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load users.')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [page])

  const filtered = rows.filter((profile) => {
    if (roleFilter !== 'all' && profile.role !== roleFilter) return false
    if (search.trim()) {
      const q = search.trim().toLowerCase()
      const matches =
        (profile.full_name ?? '').toLowerCase().includes(q) ||
        (profile.email ?? '').toLowerCase().includes(q)
      if (!matches) return false
    }
    return true
  })

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Users</h2>
          <p className="mt-1 text-sm text-gray-600">
            Accounts are created via Supabase Auth. Role changes require trusted
            server/SQL Editor access and are intentionally not available from the
            client (RLS + column grants restrict them to service_role). Use the
            safe alternative below.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search name or email"
            className="rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400"
          />
          <select
            value={roleFilter}
            onChange={(event) => setRoleFilter(event.target.value)}
            className="rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-900"
          >
            <option value="all">All roles</option>
            <option value="customer">Customer</option>
            <option value="staff">Staff</option>
            <option value="admin">Admin</option>
          </select>
        </div>
      </div>

      {loading ? (
        <Loading label="Loading users…" />
      ) : error ? (
        <ErrorState message={error} />
      ) : filtered.length === 0 ? (
        <EmptyState message="No users match the current filters." />
      ) : (
        <Card className="p-0">
          <ul className="divide-y divide-gray-200">
            {filtered.map((user) => (
              <li
                key={user.id}
                className="flex cursor-pointer flex-col gap-1 p-4 hover:bg-gray-50 sm:flex-row sm:items-center sm:justify-between"
                onClick={() => setSelected(user)}
                role="button"
                tabIndex={0}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    setSelected(user)
                  }
                }}
              >
                <div>
                  <p className="font-medium text-gray-900">
                    {user.full_name || 'Name not provided'}
                  </p>
                  <p className="text-sm text-gray-500">{user.email ?? '—'}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      user.role === 'admin'
                        ? 'red'
                        : user.role === 'staff'
                          ? 'blue'
                          : 'gray'
                    }
                  >
                    {user.role}
                  </Badge>
                  <span className="text-xs text-gray-500">
                    Joined {formatDate(user.created_at)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {!loading && !error && rows.length > PAGE_SIZE && (
        <Pagination
          page={page}
          pageSize={PAGE_SIZE}
          length={rows.length}
          onPageChange={setPage}
        />
      )}

      {selected && (
        <Card className="space-y-3">
          <div className="flex items-start justify-between">
            <h3 className="text-base font-semibold text-gray-900">User details</h3>
            <button
              type="button"
              onClick={() => setSelected(null)}
              className="text-sm font-medium text-gray-500 hover:text-gray-700"
              aria-label="Close details"
            >
              Close
            </button>
          </div>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-sm font-medium text-gray-500">Name</dt>
              <dd className="mt-1 text-sm text-gray-900">
                {selected.full_name || '(none)'}
              </dd>
            </div>
            <div>
              <dt className="text-sm font-medium text-gray-500">Email</dt>
              <dd className="mt-1 text-sm text-gray-900">{selected.email ?? '—'}</dd>
            </div>
            <div>
              <dt className="text-sm font-medium text-gray-500">Role</dt>
              <dd className="mt-1">
                <Badge
                  tone={
                    selected.role === 'admin'
                      ? 'red'
                      : selected.role === 'staff'
                        ? 'blue'
                        : 'gray'
                  }
                >
                  {selected.role}
                </Badge>
              </dd>
            </div>
            <div>
              <dt className="text-sm font-medium text-gray-500">Created</dt>
              <dd className="mt-1 text-sm text-gray-900">
                {formatDate(selected.created_at)}
              </dd>
            </div>
          </dl>

          <div className="rounded-md border border-amber-200 bg-amber-50 p-3">
            <p className="text-sm font-medium text-amber-900">Role changes</p>
            <p className="mt-1 text-sm text-amber-800">
              Changing a user's role is intentionally not available from the
              client: Row Level Security restricts profile updates to the owner
              (and only the <code>full_name</code> column is grantable), and the
              database prevents role escalation. To change a role, use the
              trusted Supabase SQL Editor or a server/service_role process, e.g.:
            </p>
            <pre className="mt-2 overflow-x-auto rounded bg-white p-2 text-xs text-gray-800">
              {`update public.profiles
  set role = 'staff'
 where id = '<verified-uuid>';`}
            </pre>
            <p className="mt-2 text-xs text-amber-800">
              Never promote yourself or remove your own final administrative access
              from the client. Always verify identity out-of-band before changing
              roles. Account creation/deletion likewise require service_role and
              should be handled by an admin server process or the Supabase dashboard.
            </p>
          </div>
        </Card>
      )}
    </div>
  )
}
