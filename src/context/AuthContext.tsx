/* eslint-disable react-refresh/only-export-components -- context module exports a provider, hook, and helper */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import type { Profile, UserRole } from '@/types'

interface AuthContextValue {
  session: Session | null
  user: User | null
  profile: Profile | null
  role: UserRole | null
  loading: boolean
  profileError: string | null
  signIn: (email: string, password: string) => Promise<string | null>
  signUp: (
    fullName: string,
    email: string,
    password: string,
  ) => Promise<{ error: string | null; needsEmailConfirmation: boolean }>
  signOut: () => Promise<string | null>
  refreshProfile: () => Promise<void>
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

/** Dashboard path for a given role. */
export function dashboardPathFor(role: UserRole | null): string {
  if (role === 'staff') return '/staff'
  if (role === 'admin') return '/admin'
  return '/customer'
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [profileError, setProfileError] = useState<string | null>(null)

  const fetchProfile = useCallback(async (userId: string): Promise<Profile | null> => {
    setProfileError(null)
    const { data, error } = await supabase
      .from('profiles')
      .select('id, full_name, email, role, created_at, updated_at')
      .eq('id', userId)
      .single()

    if (error) {
      setProfileError(error.message)
      setProfile(null)
      return null
    }

    const next = data as Profile
    setProfile(next)
    return next
  }, [])

  useEffect(() => {
    let cancelled = false

    async function bootstrap() {
      const {
        data: { session: initialSession },
      } = await supabase.auth.getSession()

      if (cancelled) return

      setSession(initialSession)
      setUser(initialSession?.user ?? null)

      if (initialSession?.user) {
        await fetchProfile(initialSession.user.id)
        if (cancelled) return
      } else {
        setProfile(null)
      }

      setLoading(false)
    }

    void bootstrap()

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, newSession) => {
      setSession(newSession)
      setUser(newSession?.user ?? null)

      if (!newSession?.user) {
        setProfile(null)
        setProfileError(null)
        return
      }

      // Defer the profile lookup so we don't call supabase.auth inside the
      // callback (which can deadlock). The DB read is safe, but deferring keeps
      // the callback lightweight and avoids re-entrancy.
      window.setTimeout(() => {
        void fetchProfile(newSession.user.id).then(() => setLoading(false))
      }, 0)
    })

    return () => {
      cancelled = true
      subscription.unsubscribe()
    }
  }, [fetchProfile])

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return error?.message ?? null
  }, [])

  const signUp = useCallback(
    async (
      fullName: string,
      email: string,
      password: string,
    ): Promise<{ error: string | null; needsEmailConfirmation: boolean }> => {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: fullName } },
      })

      if (error) return { error: error.message, needsEmailConfirmation: false }
      // No session => email confirmation is enabled; the user must confirm.
      return { error: null, needsEmailConfirmation: !data.session }
    },
    [],
  )

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut()
    return error?.message ?? null
  }, [])

  const refreshProfile = useCallback(async () => {
    if (!user) return
    await fetchProfile(user.id)
  }, [user, fetchProfile])

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user,
      profile,
      role: profile?.role ?? null,
      loading,
      profileError,
      signIn,
      signUp,
      signOut,
      refreshProfile,
    }),
    [session, user, profile, loading, profileError, signIn, signUp, signOut, refreshProfile],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within an AuthProvider')
  return ctx
}
