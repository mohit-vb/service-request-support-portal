import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { useAuth } from '@/context/AuthContext'
import { supabase } from '@/lib/supabase'
import type { StaffTicket } from '@/types'

const STATUSES = [
  'new',
  'open',
  'in_progress',
  'waiting_for_customer',
  'waiting_for_staff',
  'resolved',
  'closed',
] as const

const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const

type AssignmentFilter = 'all' | 'unassigned' | 'me'

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  try {
    return new Date(value).toLocaleString()
  } catch {
    return value
  }
}

export default function StaffDashboard() {
  const { user, profile, loading: authLoading } = useAuth()

  const [tickets, setTickets] = useState<StaffTicket[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [priorityFilter, setPriorityFilter] = useState<string>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [assignmentFilter, setAssignmentFilter] = useState<AssignmentFilter>('all')
  const [search, setSearch] = useState('')

  const [actingId, setActingId] = useState<string | null>(null)
  const [actionMessage, setActionMessage] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      if (!user?.id) {
        setTickets([])
        setLoading(false)
        return
      }
      setLoading(true)
      setError(null)
      const { data, error: fetchError } = await supabase
        .from('tickets')
        .select(
          'id, reference, subject, priority, status, assigned_to, team_id, category_id, customer_id, created_at, updated_at, first_response_at, first_response_due_at, resolution_due_at, customer:profiles!tickets_customer_id_fkey(full_name, email), assignee:profiles!tickets_assigned_to_fkey(full_name, email), categories(name), teams(name)',
        )
        .order('created_at', { ascending: false })

      if (fetchError) {
        setError(fetchError.message)
        setTickets([])
      } else {
        setTickets((data ?? []) as unknown as StaffTicket[])
      }
      setLoading(false)
    }

    void load()
    // Re-run on mount, when the authenticated user changes, or after a claim.
  }, [user?.id, refreshKey])

  const categories = useMemo(() => {
    const names = new Set<string>()
    for (const ticket of tickets) {
      const name = ticket.categories?.name
      if (name) names.add(name)
    }
    return Array.from(names).sort()
  }, [tickets])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return tickets.filter((ticket) => {
      if (statusFilter !== 'all' && ticket.status !== statusFilter) return false
      if (priorityFilter !== 'all' && ticket.priority !== priorityFilter) return false
      if (categoryFilter !== 'all' && (ticket.categories?.name ?? '') !== categoryFilter)
        return false
      const isUnassigned = ticket.assigned_to === null && ticket.team_id === null
      if (assignmentFilter === 'unassigned' && !isUnassigned) return false
      if (assignmentFilter === 'me' && ticket.assigned_to !== user?.id) return false
      if (query) {
        const haystack = `${ticket.reference} ${ticket.subject}`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
  }, [tickets, statusFilter, priorityFilter, categoryFilter, assignmentFilter, search, user?.id])

  const stats = useMemo(() => {
    const total = tickets.length
    const unassigned = tickets.filter(
      (ticket) => ticket.assigned_to === null && ticket.team_id === null,
    ).length
    const assignedToMe = tickets.filter((ticket) => ticket.assigned_to === user?.id).length
    return { total, unassigned, assignedToMe }
  }, [tickets, user?.id])

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {}
    for (const ticket of tickets) counts[ticket.status] = (counts[ticket.status] ?? 0) + 1
    return counts
  }, [tickets])

  async function handleClaim(ticketId: string) {
    setActionMessage(null)
    setActionError(null)
    setActingId(ticketId)
    try {
      const { data, error } = await supabase.rpc('claim_unassigned_ticket', {
        p_ticket_id: ticketId,
      })
      if (error) {
        setActionError(error.message)
        return
      }
      const result = Array.isArray(data) ? data[0] : data
      if (result && result.success === false) {
        setActionError(result.message ?? 'Could not claim this ticket.')
        return
      }
      setActionMessage('Ticket claimed successfully.')
      setRefreshKey((key) => key + 1)
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Something went wrong while claiming.',
      )
    } finally {
      setActingId(null)
    }
  }

  if (authLoading) {
    return (
      <div className="p-6">
        <p className="text-sm text-gray-600">Loading…</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Staff Workspace</h1>
        <p className="mt-1 text-gray-600">
          Welcome{profile?.full_name ? `, ${profile.full_name}` : ''}. Review and manage the
          tickets available to you.
        </p>
      </div>

      {actionMessage && (
        <p role="status" className="rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800">
          {actionMessage}
        </p>
      )}
      {actionError && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {actionError}
        </p>
      )}

      <section aria-label="Overview" className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <StatCard label="Accessible tickets" value={stats.total} />
        <StatCard label="Unassigned (claimable)" value={stats.unassigned} />
        <StatCard label="Assigned to you" value={stats.assignedToMe} />
      </section>

      <section aria-label="Status summary">
        <h2 className="text-sm font-medium text-gray-700">Tickets by status</h2>
        <ul className="mt-2 flex flex-wrap gap-2">
          {STATUSES.map((status) => (
            <li
              key={status}
              className="rounded-full bg-gray-100 px-3 py-1 text-xs text-gray-700"
            >
              {status}: {statusCounts[status] ?? 0}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Ticket queue" className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">Ticket queue</h2>
          <button
            type="button"
            onClick={() => setRefreshKey((key) => key + 1)}
            className="rounded-md border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100"
          >
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Status</span>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            >
              <option value="all">All statuses</option>
              {STATUSES.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="font-medium text-gray-700">Priority</span>
            <select
              value={priorityFilter}
              onChange={(event) => setPriorityFilter(event.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            >
              <option value="all">All priorities</option>
              {PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {priority}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="font-medium text-gray-700">Category</span>
            <select
              value={categoryFilter}
              onChange={(event) => setCategoryFilter(event.target.value)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            >
              <option value="all">All categories</option>
              {categories.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="font-medium text-gray-700">Assignment</span>
            <select
              value={assignmentFilter}
              onChange={(event) => setAssignmentFilter(event.target.value as AssignmentFilter)}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900"
            >
              <option value="all">All</option>
              <option value="unassigned">Unassigned</option>
              <option value="me">Assigned to me</option>
            </select>
          </label>
        </div>

        <label className="block text-sm">
          <span className="font-medium text-gray-700">Search (reference or subject)</span>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search reference or subject"
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 placeholder:text-gray-400"
          />
        </label>

        {loading ? (
          <p className="text-sm text-gray-600">Loading tickets…</p>
        ) : error ? (
          <p role="alert" className="text-sm text-red-600">
            Could not load tickets: {error}
          </p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-gray-600">
            No tickets match the current filters.
          </p>
        ) : (
          <ul className="divide-y divide-gray-200 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
            {filtered.map((ticket) => {
              const unassigned = ticket.assigned_to === null && ticket.team_id === null
              return (
                <li key={ticket.id} className="p-4">
                  <Link
                    to={`/staff/tickets/${ticket.id}`}
                    className="block rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="font-medium text-gray-900 group-hover:text-blue-700">
                          {ticket.subject}
                        </p>
                        <p className="text-sm text-gray-500">
                          {ticket.reference} · {formatDate(ticket.created_at)}
                        </p>
                        <p className="mt-1 text-sm text-gray-600">
                          Customer: {ticket.customer?.full_name || ticket.customer?.email || '—'}{' '}
                          · Category: {ticket.categories?.name ?? '—'} · Team:{' '}
                          {ticket.teams?.name ?? '—'}
                        </p>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 sm:mt-0">
                        <Badge>{ticket.status}</Badge>
                        <Badge>{ticket.priority}</Badge>
                        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
                          {unassigned ? 'Unassigned' : ticket.assigned_to === user?.id ? 'Assigned to you' : 'Assigned'}
                        </span>
                      </div>
                    </div>
                  </Link>
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {unassigned ? (
                      <button
                        type="button"
                        onClick={() => void handleClaim(ticket.id)}
                        disabled={actingId === ticket.id}
                        className="rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {actingId === ticket.id ? 'Claiming…' : 'Claim Ticket'}
                      </button>
                    ) : (
                      <span className="text-sm text-gray-600">
                        Assigned to:{' '}
                        {ticket.assigned_to === user?.id
                          ? 'you'
                          : ticket.assigned_to
                            ? 'a staff member'
                            : 'a team'}
                      </span>
                    )}
                    <span className="text-sm text-gray-500">
                      First response due: {formatDate(ticket.first_response_due_at)}
                    </span>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

function StatCard({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
      <p className="text-sm text-gray-600">{label}</p>
      <p className="mt-1 text-2xl font-bold text-gray-900">{value}</p>
    </div>
  )
}

function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
      {children}
    </span>
  )
}
