import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useAuth } from '@/context/AuthContext'
import { supabase } from '@/lib/supabase'
import CreateTicketForm from '@/features/tickets/CreateTicketForm'

interface Ticket {
  id: string
  reference: string
  subject: string
  status: string
  priority: string
  created_at: string
}

function formatDate(value: string): string {
  try {
    return new Date(value).toLocaleDateString()
  } catch {
    return value
  }
}

export default function CustomerDashboard() {
  const { user, loading: authLoading } = useAuth()
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [loadingTickets, setLoadingTickets] = useState(true)
  const [ticketsError, setTicketsError] = useState<string | null>(null)
  const [showForm, setShowForm] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    async function load() {
      if (!user?.id) {
        setTickets([])
        setLoadingTickets(false)
        return
      }
      setLoadingTickets(true)
      setTicketsError(null)
      const { data, error } = await supabase
        .from('tickets')
        .select('id, reference, subject, status, priority, created_at')
        .eq('customer_id', user.id)
        .order('created_at', { ascending: false })

      if (error) {
        setTicketsError(error.message)
        setTickets([])
      } else {
        setTickets(data ?? [])
      }
      setLoadingTickets(false)
    }

    void load()
    // Re-run on mount, when the authenticated user changes, or after a new
    // ticket is created (refreshKey).
  }, [user?.id, refreshKey])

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
        <h1 className="text-2xl font-bold text-gray-900">Customer Dashboard</h1>
        <p className="mt-1 text-gray-600">
          Submit service requests and track their status.
        </p>
      </div>

      <section aria-label="Create ticket">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">
            {showForm ? 'New ticket' : 'Need help?'}
          </h2>
          {!showForm && (
            <button
              type="button"
              onClick={() => setShowForm(true)}
              className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700"
            >
              Create New Ticket
            </button>
          )}
        </div>

          {showForm && (
            <div className="mt-4">
              <CreateTicketForm
                onCreated={() => setRefreshKey((key) => key + 1)}
                onClose={() => setShowForm(false)}
              />
            </div>
          )}
      </section>

      <section aria-label="My tickets">
        <h2 className="text-lg font-semibold text-gray-900">My tickets</h2>

        {loadingTickets ? (
          <p className="mt-3 text-sm text-gray-600">Loading your tickets…</p>
        ) : ticketsError ? (
          <p role="alert" className="mt-3 text-sm text-red-600">
            Could not load your tickets: {ticketsError}
          </p>
        ) : tickets.length === 0 ? (
          <p className="mt-3 text-sm text-gray-600">
            You have no tickets yet. Use “Create New Ticket” to get started.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-gray-200 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
            {tickets.map((ticket) => (
              <li key={ticket.id} className="p-4">
                <Link
                  to={`/customer/tickets/${ticket.id}`}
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
                    </div>
                    <div className="mt-2 flex shrink-0 items-center gap-2 sm:mt-0">
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
                        {ticket.status}
                      </span>
                      <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-700">
                        {ticket.priority}
                      </span>
                    </div>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
