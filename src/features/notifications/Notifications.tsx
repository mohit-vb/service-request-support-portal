import { useState } from 'react'
import { Link } from 'react-router'
import { useNotifications } from '@/hooks/useNotifications'
import { useAuth } from '@/context/AuthContext'
import { Button } from '@/components/ui/Button'
import type { Notification } from '@/types'

function formatDate(value: string): string {
  try {
    return new Date(value).toLocaleString()
  } catch {
    return value
  }
}

function isTicketNotification(
  notification: Notification,
): notification is Notification & { ticket_id: string } {
  return notification.ticket_id !== null
}

export default function Notifications() {
  const {
    notifications,
    unreadCount,
    loading,
    error,
    refresh,
    markAsRead,
    markAllAsRead,
  } = useNotifications()
  const { profile } = useAuth()
  const [pendingId, setPendingId] = useState<string | null>(null)

  // Route to the right ticket detail page for the signed-in role. Access to the
  // ticket itself is still enforced by RLS on the target page. Admins have no
  // dedicated ticket detail route, so they see the notification without a link.
  function ticketUrl(ticketId: string): string | null {
    if (profile?.role === 'staff') return `/staff/tickets/${ticketId}`
    if (profile?.role === 'customer') return `/customer/tickets/${ticketId}`
    return null
  }

  async function handleOpen(notification: Notification) {
    if (notification.is_read) return
    setPendingId(notification.id)
    await markAsRead(notification.id)
    setPendingId(null)
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Notifications</h1>
          <p className="mt-1 text-sm text-gray-600">
            {unreadCount > 0
              ? `${unreadCount} unread`
              : 'You are all caught up.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => void markAllAsRead()}
            disabled={unreadCount === 0 || loading}
          >
            Mark all as read
          </Button>
          <Button type="button" variant="outline" onClick={refresh} disabled={loading}>
            Refresh
          </Button>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          {error}
        </p>
      )}

      {loading && notifications.length === 0 ? (
        <p className="text-sm text-gray-600">Loading notifications…</p>
      ) : notifications.length === 0 ? (
        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <p className="text-sm text-gray-700">No notifications yet.</p>
          <p className="mt-1 text-sm text-gray-500">
            When something changes on a ticket you are involved in, it will show up here.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {notifications.map((notification) => {
            const unread = !notification.is_read
            const isPending = pendingId === notification.id
            return (
              <li
                key={notification.id}
                className={`rounded-xl border bg-white p-4 shadow-sm ${
                  unread ? 'border-blue-300' : 'border-gray-200'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void handleOpen(notification)}
                  className="block w-full text-left"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-gray-900">
                      {notification.title}
                    </span>
                    {unread && (
                      <span className="rounded-full bg-blue-600 px-2 py-0.5 text-xs font-medium text-white">
                        New
                      </span>
                    )}
                    <span className="text-xs text-gray-500">
                      {formatDate(notification.created_at)}
                    </span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-gray-700">
                    {notification.message}
                  </p>
                </button>
                <div className="mt-3 flex items-center gap-2">
                  {!notification.is_read && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handleOpen(notification)}
                      disabled={isPending}
                    >
                      {isPending ? 'Marking…' : 'Mark as read'}
                    </Button>
                  )}
                  {isTicketNotification(notification) &&
                    ticketUrl(notification.ticket_id) && (
                      <Link
                        to={ticketUrl(notification.ticket_id)!}
                        className="text-sm font-medium text-blue-600 hover:text-blue-500"
                      >
                        View ticket
                      </Link>
                    )}
                </div>
              </li>
            )
          })}
        </ul>
      )}

      <p className="text-xs text-gray-500">
        Showing your notifications only. Marking a notification as read updates it
        immediately.
      </p>
    </div>
  )
}
