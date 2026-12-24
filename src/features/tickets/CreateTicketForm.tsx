import { useEffect, useState, type FormEvent } from 'react'
import { supabase } from '@/lib/supabase'

interface CreateTicketFormProps {
  /** Called after a successful creation so the parent can refresh its list. */
  onCreated: () => void
  /** Called when the user explicitly closes the form. */
  onClose?: () => void
}

interface Category {
  id: string
  name: string
}

export default function CreateTicketForm({ onCreated, onClose }: CreateTicketFormProps) {
  const [categories, setCategories] = useState<Category[]>([])
  const [categoriesError, setCategoriesError] = useState<string | null>(null)
  const [categoryId, setCategoryId] = useState('')
  const [subject, setSubject] = useState('')
  const [description, setDescription] = useState('')
  const [loadingCategories, setLoadingCategories] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [reference, setReference] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function loadCategories() {
      setLoadingCategories(true)
      setCategoriesError(null)
      const { data, error } = await supabase
        .from('categories')
        .select('id, name')
        .eq('is_active', true)
        .order('name')

      if (cancelled) return

      if (error) {
        setCategoriesError(error.message)
        setCategories([])
      } else {
        setCategories(data ?? [])
      }
      setLoadingCategories(false)
    }

    void loadCategories()
    return () => {
      cancelled = true
    }
  }, [])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError(null)
    setSuccess(null)
    setReference(null)

    if (!categoryId) {
      setError('Please select a category.')
      return
    }
    if (!subject.trim()) {
      setError('Please enter a subject.')
      return
    }
    if (!description.trim()) {
      setError('Please enter a description.')
      return
    }

    setSubmitting(true)
    try {
      // The database RPC handles ownership, defaults (priority = 'normal'),
      // reference generation, history, and automation.
      const { data, error: rpcError } = await supabase.rpc('create_ticket', {
        p_category_id: categoryId,
        p_subject: subject.trim(),
        p_description: description.trim(),
      })

      if (rpcError) {
        setError(
          rpcError.message.includes('does not exist')
            ? 'Ticket creation is not configured yet: the database create_ticket function is missing.'
            : rpcError.message,
        )
        return
      }

      // The RPC may return the new ticket (or its reference) depending on its
      // definition. Surface a reference when present; the refreshed list below
      // always reflects the created ticket.
      const created = (Array.isArray(data) ? data[0] : data) as
        | { reference?: string }
        | null
      const ref = created?.reference ?? null

      setSuccess('Your ticket has been submitted successfully.')
      setReference(ref ?? null)
      setCategoryId('')
      setSubject('')
      setDescription('')
      onCreated()
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Something went wrong while submitting your ticket. Please try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <div className="flex items-start justify-between gap-4">
        <h2 className="text-lg font-semibold text-gray-900">Create a new ticket</h2>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close form"
            className="rounded-md px-2 py-1 text-sm font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-700"
          >
            Close
          </button>
        )}
      </div>

      {success && (
        <div
          role="status"
          className="mt-4 rounded-md border border-green-200 bg-green-50 p-3 text-sm text-green-800"
        >
          <p>{success}</p>
          {reference && <p className="mt-1">Ticket reference: {reference}</p>}
          <button
            type="button"
            onClick={() => setSuccess(null)}
            className="mt-2 text-sm font-medium text-green-700 underline"
          >
            Dismiss
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-4 space-y-4">
        <div>
          <label
            className="block text-sm font-medium text-gray-700"
            htmlFor="category"
          >
            Category
          </label>
          {categoriesError && (
            <p role="alert" className="mt-1 text-sm text-red-600">
              Could not load categories: {categoriesError}
            </p>
          )}
          {!categoriesError && categories.length === 0 && !loadingCategories && (
            <p role="alert" className="mt-1 text-sm text-red-600">
              No active categories are available. Please contact support before
              creating a ticket.
            </p>
          )}
          <select
            id="category"
            value={categoryId}
            onChange={(event) => setCategoryId(event.target.value)}
            disabled={loadingCategories || categories.length === 0}
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 disabled:opacity-60"
          >
            <option value="">
              {loadingCategories
                ? 'Loading categories…'
                : categoriesError
                  ? 'Categories unavailable'
                  : 'Select a category'}
            </option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label
            className="block text-sm font-medium text-gray-700"
            htmlFor="subject"
          >
            Subject
          </label>
          <input
            id="subject"
            type="text"
            required
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 placeholder:text-gray-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600"
            placeholder="Brief summary of your request"
          />
        </div>

        <div>
          <label
            className="block text-sm font-medium text-gray-700"
            htmlFor="description"
          >
            Description
          </label>
          <textarea
            id="description"
            required
            rows={4}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 placeholder:text-gray-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600"
            placeholder="Provide details about your request"
          />
        </div>

        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting || loadingCategories || categories.length === 0}
          className="inline-flex items-center justify-center rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {submitting ? 'Submitting…' : 'Submit ticket'}
        </button>
      </form>
    </section>
  )
}
