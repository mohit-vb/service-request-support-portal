import type { ReactNode } from 'react'
import { Navigate } from 'react-router'
import { useAuth, dashboardPathFor } from '@/context/AuthContext'
import type { UserRole } from '@/types'
import AuthLoading from '@/components/protected/AuthLoading'

export function RequireRole({
  role,
  children,
}: {
  role: UserRole
  children: ReactNode
}) {
  const { user, profile, loading } = useAuth()

  if (loading) return <AuthLoading />
  if (!user) return <Navigate to="/login" replace />
  if (!profile) return <AuthLoading />

  if (profile.role !== role) {
    // Authenticated but on the wrong role's route -> send to their dashboard.
    return <Navigate to={dashboardPathFor(profile.role)} replace />
  }

  return <>{children}</>
}
