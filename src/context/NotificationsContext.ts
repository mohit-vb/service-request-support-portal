import { createContext, useContext } from 'react'
import type { Notification } from '@/types'

export interface NotificationsContextValue {
  notifications: Notification[]
  unreadCount: number
  loading: boolean
  error: string | null
  refresh: () => void
  markAsRead: (id: string) => Promise<void>
  markAllAsRead: () => Promise<void>
}

export const NotificationsContext = createContext<NotificationsContextValue | null>(
  null,
)

export function useNotifications(): NotificationsContextValue {
  const context = useContext(NotificationsContext)
  if (!context) {
    throw new Error('useNotifications must be used within a NotificationsProvider')
  }
  return context
}
