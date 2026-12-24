import { useEffect, useState } from 'react'

export interface AdminListState<T> {
  rows: T[]
  page: number
  pageSize: number
  loading: boolean
  error: string | null
  setPage: (page: number) => void
  reload: () => void
}

export function confirmAction(message: string): boolean {
  return window.confirm(message)
}

/**
 * Loads a page of rows from Supabase with a reasonable page size and handles
 * loading/error/empty states. `load` should be a stable callback (useCallback)
 * shaped as (from, to) => Promise<{ data, error }>. Deps control refetches.
 */
export function useAdminList<T>(
  load: (from: number, to: number) => Promise<{ data: T[] | null; error: string | null }>,
  deps: readonly unknown[],
): AdminListState<T> {
  const [page, setPage] = useState(0)
  const pageSize = 100
  const [rows, setRows] = useState<T[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  useEffect(() => {
    ;(async () => {
      setLoading(true)
      setError(null)
      const from = page * pageSize
      const to = from + pageSize - 1
      try {
        const result = await load(from, to)
        setRows(result.data ?? [])
        setError(result.error)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load data.')
      } finally {
        setLoading(false)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load, page, refreshKey, ...deps])

  const reload = () => setRefreshKey((key) => key + 1)

  return { rows, page, pageSize, loading, error, setPage, reload }
}
