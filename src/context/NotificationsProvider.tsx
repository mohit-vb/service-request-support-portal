import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { supabase } from '@/lib/supabase'
import type { Notification } from '@/types'
import { NotificationsContext } from './NotificationsContext'

const POLL_INTERVAL_MS = 60_000

/**
 * Provides a single, app-wide source of truth for the signed-in user's
 * notifications so the navigation bell and the notifications page stay
 * synchronized. Reads are scoped to the current user (RLS additionally restricts
 * to user_id = auth.uid()).
 *
 * Freshness: an initial fetch plus a Supabase Realtime channel on
 * public.notifications filtered to the signed-in user, and a polling fallback
 * (while the tab is visible) plus refetch on window focus/visibility and on
 * realtime channel errors/reconnection. New INSERTs are merged into shared state
 * (deduped by id) so the list and unread count update without a manual refresh.
 * Mark-as-read updates the shared state immediately and rolls back on failure.
 */
export function NotificationsProvider({ children }: { children: ReactNode }) {
  const [notifications, setNotifications] = useState<Notification[]>([])
  const [userId, setUserId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const userIdRef = useRef<string | null>(null)

  // Resolve the signed-in user id and keep it in sync with auth state.
  useEffect(() => {
    let active = true
    async function syncUserId() {
      const {
        data: { session },
      } = await supabase.auth.getSession()
      if (!active) return
      setUserId(session?.user?.id ?? null)
    }
    void syncUserId()
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      setUserId(session?.user?.id ?? null)
    })
    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  // Fetch the user's notifications (on mount, user change, refresh, or reconnect).
  // When the authenticated user changes, immediately clear the previous user's
  // notifications (and reset error/loading) before fetching the new user's, so
  // no previous user's data is shown during account switching.
  useEffect(() => {
    let active = true
    const previousUserId = userIdRef.current
    const userIdChanged = previousUserId !== userId
    userIdRef.current = userId

    ;(async () => {
      if (!userId) {
        setNotifications([])
        setError(null)
        setLoading(false)
        return
      }
      if (userIdChanged) {
        // Clear the previous account's data before fetching the new account's.
        setNotifications([])
        setError(null)
      }
      setLoading(true)
      setError(null)
      const { data, error: fetchError } = await supabase
        .from('notifications')
        .select('id, user_id, ticket_id, title, message, is_read, created_at')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
      if (!active) return
      if (fetchError) {
        setError(fetchError.message)
      } else {
        setNotifications((data ?? []) as Notification[])
      }
      if (active) setLoading(false)
    })()
    return () => {
      active = false
    }
  }, [userId, refreshKey])

  // Realtime: subscribe to this user's notifications only. Merge inserts/updates
  // into shared state (deduped) so the bell and list update immediately.
  useEffect(() => {
    if (!userId) return
    let channel: ReturnType<typeof supabase.channel> | null = null
    let active = true

    const applyRow = (row: Notification) => {
      setNotifications((prev) => {
        const exists = prev.some((n) => n.id === row.id)
        if (row.is_read) {
          // Update: replace in place if present; otherwise prepend.
          if (exists) return prev.map((n) => (n.id === row.id ? row : n))
          return [row, ...prev]
        }
        // Insert/new: prepend if new, replace if it already exists (e.g. an
        // update that is still unread).
        if (exists) return prev.map((n) => (n.id === row.id ? row : n))
        return [row, ...prev]
      })
    }

    async function setup() {
      channel = supabase
        .channel(`notifications:${userId}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'notifications',
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            if (!active) return
            applyRow(payload.new as Notification)
          },
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'notifications',
            filter: `user_id=eq.${userId}`,
          },
          (payload) => {
            if (!active) return
            applyRow(payload.new as Notification)
          },
        )
        .subscribe((status) => {
          // On close/ended/canceled or a retryable status, refetch to reconcile
          // any missed events and re-subscribe (Supabase auto-resubscribes, but
          // a refetch guarantees consistency after reconnection).
          if (
            status === 'TIMED_OUT' ||
            status === 'CLOSED' ||
            status === 'CHANNEL_ERROR'
          ) {
            if (active) setRefreshKey((key) => key + 1)
          }
        })
    }

    void setup()

    return () => {
      active = false
      if (channel) void channel.unsubscribe()
    }
  }, [userId])

  // Fallback for environments where the table is not in the Realtime
  // publication (no migration changes): poll while visible, and refetch on
  // window focus/visibility. Dedupe/update logic in applyRow prevents dupes.
  useEffect(() => {
    if (!userId) return
    let visible = typeof window !== 'undefined' && document.visibilityState === 'visible'

    const onVisibility = () => {
      visible = document.visibilityState === 'visible'
      if (visible) setRefreshKey((key) => key + 1)
    }
    const onFocus = () => {
      if (document.visibilityState === 'visible') setRefreshKey((key) => key + 1)
    }

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)

    const id = window.setInterval(() => {
      if (visible) setRefreshKey((key) => key + 1)
    }, POLL_INTERVAL_MS)

    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
    }
  }, [userId])

  const unreadCount = notifications.filter((n) => !n.is_read).length

  const refresh = useCallback(() => setRefreshKey((key) => key + 1), [])

  const markAsRead = useCallback(
    async (id: string) => {
      if (!userId) return
      const current = notifications
      const target = current.find((n) => n.id === id)
      if (!target || target.is_read) return

      // Optimistic update: the shared state (and thus the bell badge) updates
      // immediately. Roll back if the database update fails so the count stays
      // correct on error.
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)),
      )

      const { error: updateError } = await supabase
        .from('notifications')
        .update({ is_read: true })
        .eq('id', id)
        .eq('user_id', userId)
      if (updateError) {
        setError(updateError.message)
        setNotifications(current)
      }
    },
    [userId, notifications],
  )

  const markAllAsRead = useCallback(async () => {
    if (!userId) return
    const current = notifications
    if (!current.some((n) => !n.is_read)) return

    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })))

    const { error: updateError } = await supabase
      .from('notifications')
      .update({ is_read: true })
      .eq('user_id', userId)
      .eq('is_read', false)
    if (updateError) {
      setError(updateError.message)
      setNotifications(current)
    }
  }, [userId, notifications])

  const value = useMemo(
    () => ({
      notifications,
      unreadCount,
      loading,
      error,
      refresh,
      markAsRead,
      markAllAsRead,
    }),
    [notifications, unreadCount, loading, error, refresh, markAsRead, markAllAsRead],
  )

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  )
}
