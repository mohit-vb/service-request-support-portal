import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { Card, Loading, ErrorState, EmptyState } from './adminUi'

interface Ticket {
  id: string
  reference: string
  status: string
  priority: string
  created_at: string
  category_id: string | null
  team_id: string | null
}

interface HistoryRow {
  ticket_id: string
  action: string
  new_value: unknown
  created_at: string
}

const LIMIT = 500

const STATUSES = [
  'new',
  'open',
  'in_progress',
  'waiting_for_customer',
  'waiting_for_staff',
  'resolved',
  'closed',
]

const PRIORITIES = ['low', 'normal', 'high', 'urgent']

function referenceOf(ticket: Ticket): string {
  return ticket.reference || ticket.id.slice(0, 8)
}

export default function Reports() {
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [resolvedHistory, setResolvedHistory] = useState<HistoryRow[]>([])
  const [asOf, setAsOf] = useState(() => Date.now())
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    ;(async () => {
      setLoading(true)
      setError(null)
      try {
        const now = Date.now()
        const [ticketsRes, historyRes] = await Promise.all([
          supabase
            .from('tickets')
            .select('id, reference, status, priority, created_at, category_id, team_id')
            .order('created_at', { ascending: false })
            .limit(LIMIT),
          supabase
            .from('ticket_history')
            .select('ticket_id, action, new_value, created_at')
            .eq('action', 'status_changed')
            .order('created_at', { ascending: false })
            .limit(LIMIT),
        ])
        if (!active) return
        setAsOf(now)
        if (ticketsRes.error) setError(ticketsRes.error.message)
        if (historyRes.error) setError(historyRes.error.message)
        setTickets((ticketsRes.data ?? []) as Ticket[])
        setResolvedHistory((historyRes.data ?? []) as HistoryRow[])
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load reports.')
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [])

  function countBy(field: keyof Ticket, values: string[]): Record<string, number> {
    const counts = values.reduce<Record<string, number>>((acc, value) => {
      acc[value] = 0
      return acc
    }, {})
    for (const ticket of tickets) {
      const key = String(ticket[field])
      if (key in counts) counts[key] += 1
    }
    return counts
  }

  const statusCounts = countBy('status', STATUSES)
  const priorityCounts = countBy('priority', PRIORITIES)

  // Resolve tickets are derived from ticket_history: a status_changed entry
  // whose new_value is the JSON string "resolved". There is no resolved_at
  // column on tickets, so the audit log is the source of truth.
  const resolvedTicketIds = new Set<string>()
  for (const row of resolvedHistory) {
    if (row.new_value === 'resolved' || row.new_value === '"resolved"') {
      resolvedTicketIds.add(row.ticket_id)
    }
  }
  const resolved = resolvedTicketIds.size

  const recentlyResolved = resolvedHistory
    .filter(
      (row) => row.new_value === 'resolved' || row.new_value === '"resolved"',
    )
    .slice(0, 10)

  const ticketById = new Map(tickets.map((ticket) => [ticket.id, ticket]))
  const recentlyResolvedTickets = recentlyResolved
    .map((row) => ticketById.get(row.ticket_id))
    .filter((ticket): ticket is Ticket => Boolean(ticket))

  const olderThan30 = tickets.filter(
    (ticket) =>
      asOf - new Date(ticket.created_at).getTime() > 30 * 24 * 60 * 60 * 1000,
  ).length

  const recent = tickets.slice(0, 10)

  if (loading) return <Loading label="Loading reports…" />
  if (error) return <ErrorState message={error} />
  if (tickets.length === 0 && resolvedHistory.length === 0) {
    return <EmptyState message="No ticket data to report yet." />
  }

  return (
    <div className="space-y-6">
      <Card>
        <h2 className="text-base font-semibold text-gray-900">Summary</h2>
        <ul className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <li className="rounded-md bg-gray-50 px-3 py-2">
            <span className="block text-gray-500">Tickets loaded</span>
            <span className="text-lg font-semibold text-gray-900">{tickets.length}</span>
          </li>
          <li className="rounded-md bg-gray-50 px-3 py-2">
            <span className="block text-gray-500">Resolved (from history)</span>
            <span className="text-lg font-semibold text-gray-900">{resolved}</span>
          </li>
          <li className="rounded-md bg-gray-50 px-3 py-2">
            <span className="block text-gray-500">Created &gt; 30 days ago</span>
            <span className="text-lg font-semibold text-gray-900">{olderThan30}</span>
          </li>
        </ul>
        <p className="mt-2 text-xs text-gray-500">
          Resolved counts are derived from ticket_history status changes to
          "resolved"; tickets have no resolved_at column.
        </p>
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-gray-900">By status</h2>
        <ul className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
          {STATUSES.map((status) => (
            <li key={status} className="flex items-center justify-between rounded-md bg-gray-50 px-3 py-2">
              <span className="text-gray-700">{status}</span>
              <span className="font-semibold text-gray-900">{statusCounts[status] ?? 0}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-gray-900">By priority</h2>
        <ul className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
          {PRIORITIES.map((priority) => (
            <li key={priority} className="flex items-center justify-between rounded-md bg-gray-50 px-3 py-2">
              <span className="text-gray-700">{priority}</span>
              <span className="font-semibold text-gray-900">
                {priorityCounts[priority] ?? 0}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-gray-900">Recently created</h2>
        <ul className="mt-3 divide-y divide-gray-200 text-sm">
          {recent.map((ticket) => (
            <li key={ticket.id} className="py-2">
              <span className="font-medium text-gray-900">
                {referenceOf(ticket)}
              </span>{' '}
              <span className="text-gray-500">
                {ticket.status} · {ticket.priority} ·{' '}
                {new Date(ticket.created_at).toLocaleDateString()}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <Card>
        <h2 className="text-base font-semibold text-gray-900">Recently resolved</h2>
        {recentlyResolvedTickets.length === 0 ? (
          <p className="mt-2 text-sm text-gray-500">No resolved transitions in the loaded window.</p>
        ) : (
          <ul className="mt-3 divide-y divide-gray-200 text-sm">
            {recentlyResolvedTickets.map((ticket) => (
              <li key={ticket.id} className="py-2">
                <span className="font-medium text-gray-900">{referenceOf(ticket)}</span>{' '}
                <span className="text-gray-500">
                  resolved {new Date(ticket.created_at).toLocaleDateString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <p className="text-xs text-gray-500">
        Report aggregates up to the most recent {LIMIT} tickets and the most recent{' '}
        {LIMIT} status-change history entries.
      </p>
    </div>
  )
}
