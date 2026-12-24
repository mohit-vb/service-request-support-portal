import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link, useParams } from 'react-router'
import { useAuth } from '@/context/AuthContext'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/Button'
import {
  downloadFile,
  formatBytes,
  getSignedUrl,
  insertAttachmentMetadata,
  uploadFileToBucket,
  validateFile,
  deleteAttachmentMetadata,
  storagePathFor,
  MAX_FILE_SIZE,
  attachmentToRecord,
} from '@/lib/attachments'
import type {
  HistoryEntry,
  StaffReply,
  StaffTicket,
  TicketAttachment,
} from '@/types'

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

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  try {
    return new Date(value).toLocaleString()
  } catch {
    return value
  }
}

function prettyJson(value: unknown | null): string {
  if (value == null) return '—'
  try {
    return JSON.stringify(value, null, 2)
  } catch {
    return String(value)
  }
}

type SlaStatus = 'completed' | 'ontrack' | 'overdue' | 'none'

// Live "now" so SLA indicators recompute while the page stays open.
function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}

function firstResponseStatus(
  ticket: StaffTicket,
  now: Date,
): SlaStatus {
  if (ticket.first_response_at) return 'completed'
  if (!ticket.first_response_due_at) return 'none'
  return new Date(ticket.first_response_due_at).getTime() > now.getTime()
    ? 'ontrack'
    : 'overdue'
}

function resolutionStatus(ticket: StaffTicket, now: Date): SlaStatus {
  if (ticket.status === 'resolved' || ticket.status === 'closed') return 'completed'
  if (!ticket.resolution_due_at) return 'none'
  return new Date(ticket.resolution_due_at).getTime() > now.getTime()
    ? 'ontrack'
    : 'overdue'
}

const SLASTYLE: Record<SlaStatus, string> = {
  completed: 'bg-green-100 text-green-800',
  ontrack: 'bg-gray-100 text-gray-700',
  overdue: 'bg-amber-100 text-amber-800',
  none: 'bg-gray-100 text-gray-500',
}

const SLALABEL: Record<SlaStatus, string> = {
  completed: 'Completed',
  ontrack: 'On track',
  overdue: 'Overdue',
  none: 'No SLA',
}

function SlaIndicator({ status }: { status: SlaStatus }) {
  return (
    <span
      className={`inline-flex w-fit rounded-full px-2 py-0.5 text-xs font-medium ${SLASTYLE[status]}`}
    >
      {SLALABEL[status]}
    </span>
  )
}

function SlaField({
  label,
  dueAt,
  status,
}: {
  label: string
  dueAt: string | null
  status: SlaStatus
}) {
  return (
    <div>
      <dt className="text-sm font-medium text-gray-500">{label}</dt>
      <dd className="mt-1 flex flex-wrap items-center gap-2 text-sm text-gray-900">
        <span>{formatDate(dueAt)}</span>
        <SlaIndicator status={status} />
      </dd>
    </div>
  )
}

export default function StaffTicketDetails() {
  const { ticketId } = useParams<{ ticketId: string }>()
  const { user, loading: authLoading } = useAuth()

  const [ticket, setTicket] = useState<StaffTicket | null>(null)
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([])
  const [replies, setReplies] = useState<StaffReply[]>([])
  const [attachments, setAttachments] = useState<TicketAttachment[]>([])
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)

  const [replyMode, setReplyMode] = useState<'public' | 'internal'>('public')
  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [replyError, setReplyError] = useState<string | null>(null)
  const [replySuccess, setReplySuccess] = useState<string | null>(null)

  const [managing, setManaging] = useState(false)
  const managingRef = useRef(false)
  const [manageError, setManageError] = useState<string | null>(null)
  const [manageSuccess, setManageSuccess] = useState<string | null>(null)
  const now = useNow()

  useEffect(() => {
    async function load() {
      if (!ticketId) {
        setLoading(false)
        return
      }
      setLoading(true)
      setError(null)

      const { data: ticketData, error: ticketError } = await supabase
        .from('tickets')
        .select(
          'id, reference, subject, description, priority, status, customer_id, category_id, assigned_to, team_id, created_at, updated_at, first_response_at, first_response_due_at, resolution_due_at, customer:profiles!tickets_customer_id_fkey(full_name, email), assignee:profiles!tickets_assigned_to_fkey(full_name, email), categories(name), teams(name)',
        )
        .eq('id', ticketId)
        .maybeSingle()

      if (ticketError) {
        setError(ticketError.message)
        setLoading(false)
        return
      }
      if (!ticketData) {
        setError('Ticket not found or you do not have access to it.')
        setLoading(false)
        return
      }

      const [repliesResult, attachmentsResult, historyResult, teamsResult] = await Promise.all([
        supabase
          .from('ticket_replies')
          .select('id, message, created_at, author_id, is_internal_note, profiles(full_name, email)')
          .eq('ticket_id', ticketId)
          .order('created_at', { ascending: true }),
        supabase
          .from('ticket_attachments')
          .select(
            'id, ticket_id, reply_id, uploaded_by, file_name, mime_type, file_size, created_at, storage_path',
          )
          .eq('ticket_id', ticketId)
          .order('created_at', { ascending: true }),
        supabase
          .from('ticket_history')
          .select('id, action, old_value, new_value, actor_id, created_at, profiles(full_name, email)')
          .eq('ticket_id', ticketId)
          .order('created_at', { ascending: true }),
        supabase.from('teams').select('id, name').order('name'),
      ])

      setTicket(ticketData as unknown as StaffTicket)
      setReplies((repliesResult.data ?? []) as unknown as StaffReply[])
      setAttachments((attachmentsResult.data ?? []).map(attachmentToRecord))
      setHistory((historyResult.data ?? []) as unknown as HistoryEntry[])
      setTeams((teamsResult.data ?? []) as { id: string; name: string }[])

      if (
        repliesResult.error ||
        attachmentsResult.error ||
        historyResult.error ||
        teamsResult.error
      ) {
        setError(
          repliesResult.error?.message ??
            attachmentsResult.error?.message ??
            historyResult.error?.message ??
            teamsResult.error?.message ??
            null,
        )
      }
      setLoading(false)
    }

    void load()
  }, [ticketId, reloadKey])

  async function handleReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setReplyError(null)
    setReplySuccess(null)
    if (!user?.id || !ticketId) return
    if (!message.trim()) {
      setReplyError('Please write a reply before sending.')
      return
    }
    setSubmitting(true)
    try {
      const { error } = await supabase.from('ticket_replies').insert({
        ticket_id: ticketId,
        author_id: user.id,
        message: message.trim(),
        is_internal_note: replyMode === 'internal',
      })
      if (error) {
        setReplyError(error.message)
        return
      }
      setMessage('')
      setReplySuccess('Reply posted.')
      setReloadKey((key) => key + 1)
    } catch (err) {
      setReplyError(
        err instanceof Error
          ? err.message
          : 'Something went wrong while posting your reply. Please try again.',
      )
    } finally {
      setSubmitting(false)
    }
  }

  async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    setUploadError(null)
    setUploadSuccess(null)
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!user?.id || !ticketId) return

    const validationError = validateFile(file)
    if (validationError) {
      setUploadError(validationError)
      return
    }
    if (file.size > MAX_FILE_SIZE) {
      setUploadError('File is too large. Maximum size is 10 MB.')
      return
    }

    const fileName = file.name
    const path = storagePathFor(ticketId, fileName)

    setUploading(true)
    try {
      const { data: attachmentId, error: insertError } = await insertAttachmentMetadata(
        {
          ticketId,
          replyId: null,
          fileName,
          mimeType: file.type,
          fileSize: file.size,
          storagePath: path,
        },
        user.id,
      )
      if (insertError || !attachmentId) {
        setUploadError(insertError ?? 'Could not record the attachment.')
        return
      }
      const upload = await uploadFileToBucket(path, file)
      if (!upload.ok) {
        const cleanup = await deleteAttachmentMetadata(attachmentId)
        setUploadError(
          `Upload failed: ${upload.error}.` +
            (cleanup.error
              ? ' The metadata row could not be removed automatically.'
              : ' The metadata row was removed.'),
        )
        return
      }
      setUploadSuccess(`"${fileName}" was uploaded successfully.`)
      setReloadKey((key) => key + 1)
    } catch (err) {
      setUploadError(
        err instanceof Error ? err.message : 'Something went wrong while uploading.',
      )
    } finally {
      setUploading(false)
    }
  }

  async function handleDownload(attachment: TicketAttachment) {
    setDownloadError(null)
    setDownloadingId(attachment.id)
    try {
      const signed = await getSignedUrl(attachment.storage_path)
      if (signed.url) {
        const a = document.createElement('a')
        a.href = signed.url
        a.download = attachment.file_name
        document.body.appendChild(a)
        a.click()
        a.remove()
        return
      }
      const downloaded = await downloadFile(attachment.storage_path)
      if (!downloaded.blob) {
        setDownloadError(downloaded.error ?? 'Download failed.')
        return
      }
      const url = URL.createObjectURL(downloaded.blob)
      const a = document.createElement('a')
      a.href = url
      a.download = attachment.file_name
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (err) {
      setDownloadError(err instanceof Error ? err.message : 'Download failed.')
    } finally {
      setDownloadingId(null)
    }
  }

  async function handleManage(
    patch: { status?: string; priority?: string; team_id?: string | null; assigned_to?: string | null },
  ) {
    if (managingRef.current) return
    setManageError(null)
    setManageSuccess(null)
    setManaging(true)
    managingRef.current = true
    try {
      const { error } = await supabase
        .from('tickets')
        .update(patch)
        .eq('id', ticketId)
      if (error) {
        setManageError(error.message)
        return
      }
      setManageSuccess('Ticket updated.')
      setReloadKey((key) => key + 1)
    } catch (err) {
      setManageError(
        err instanceof Error ? err.message : 'Something went wrong while updating.',
      )
    } finally {
      setManaging(false)
      managingRef.current = false
    }
  }

  async function handleClaim() {
    if (managingRef.current) return
    setManageError(null)
    setManageSuccess(null)
    setManaging(true)
    managingRef.current = true
    try {
      const { data, error } = await supabase.rpc('claim_unassigned_ticket', {
        p_ticket_id: ticketId,
      })
      if (error) {
        setManageError(error.message)
        return
      }
      const result = Array.isArray(data) ? data[0] : data
      if (result && result.success === false) {
        setManageError(result.message ?? 'Could not claim this ticket.')
        return
      }
      setManageSuccess('Ticket claimed.')
      setReloadKey((key) => key + 1)
    } catch (err) {
      setManageError(
        err instanceof Error ? err.message : 'Something went wrong while claiming.',
      )
    } finally {
      setManaging(false)
      managingRef.current = false
    }
  }

  if (authLoading) {
    return (
      <div className="p-6">
        <p className="text-sm text-gray-600">Loading…</p>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="p-6">
        <p className="text-sm text-gray-600">Loading ticket…</p>
      </div>
    )
  }

  if (error && !ticket) {
    return (
      <div className="p-6">
        <h1 className="text-xl font-bold text-gray-900">Could not load ticket</h1>
        <p role="alert" className="mt-2 text-red-600">
          {error}
        </p>
        <Link
          to="/staff"
          className="mt-4 inline font-medium text-blue-600 hover:text-blue-500"
        >
          ← Back to staff workspace
        </Link>
      </div>
    )
  }

  if (!ticket) {
    return (
      <div className="p-6">
        <h1 className="text-xl font-bold text-gray-900">Ticket not found</h1>
        <p className="mt-2 text-gray-600">
          This ticket does not exist, or you do not have access to it.
        </p>
        <Link
          to="/staff"
          className="mt-4 inline font-medium text-blue-600 hover:text-blue-500"
        >
          ← Back to staff workspace
        </Link>
      </div>
    )
  }

  const unassigned = ticket.assigned_to === null && ticket.team_id === null
  const isMine = ticket.assigned_to === user?.id
  const isTeamOnly = ticket.assigned_to === null && ticket.team_id !== null

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/staff"
          className="text-sm font-medium text-blue-600 hover:text-blue-500"
        >
          ← Back to staff workspace
        </Link>
        <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-2xl font-bold text-gray-900">{ticket.subject}</h1>
          <span className="inline-flex w-fit rounded-full bg-blue-50 px-3 py-1 text-sm font-medium text-blue-700">
            {ticket.status}
          </span>
        </div>
        <p className="mt-1 text-sm text-gray-500">{ticket.reference}</p>
      </div>

      <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900">Details</h2>
        <dl className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Customer" value={ticket.customer?.full_name || ticket.customer?.email || '—'} />
          <Field label="Category" value={ticket.categories?.name ?? 'Unknown'} />
          <Field label="Priority" value={ticket.priority} />
          <Field label="Status" value={ticket.status} />
          <Field
            label="Assigned"
            value={
              ticket.assignee?.full_name ||
              ticket.assignee?.email ||
              (ticket.assigned_to === null && ticket.team_id
                ? 'a team'
                : ticket.assigned_to === null
                  ? 'Unassigned'
                  : 'a staff member')
            }
          />
          <Field label="Team" value={ticket.teams?.name ?? '—'} />
          <Field label="Created" value={formatDate(ticket.created_at)} />
          <Field label="Last updated" value={formatDate(ticket.updated_at)} />
          <Field label="First response at" value={formatDate(ticket.first_response_at)} />
          <SlaField
            label="First response due"
            dueAt={ticket.first_response_due_at}
            status={firstResponseStatus(ticket, now)}
          />
          <SlaField
            label="Resolution due"
            dueAt={ticket.resolution_due_at}
            status={resolutionStatus(ticket, now)}
          />
        </dl>
        <div className="mt-6">
          <h3 className="text-sm font-medium text-gray-700">Description</h3>
          <p className="mt-1 whitespace-pre-wrap text-gray-800">{ticket.description}</p>
        </div>
      </section>

      <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900">Manage ticket</h2>
        {unassigned ? (
          <p className="mt-2 text-sm text-gray-600">
            This ticket is unassigned. Claim it to take ownership.
          </p>
        ) : (
          <p className="mt-2 text-sm text-gray-600">
            Assigned to: {isMine ? 'you' : isTeamOnly ? 'a team' : 'a staff member'}
          </p>
        )}

        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="block text-sm">
            <span className="font-medium text-gray-700">Status</span>
            <select
              value={ticket.status}
              onChange={(event) => void handleManage({ status: event.target.value })}
              disabled={managing || unassigned}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 disabled:opacity-60"
            >
              {STATUSES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="font-medium text-gray-700">Priority</span>
            <select
              value={ticket.priority}
              onChange={(event) => void handleManage({ priority: event.target.value })}
              disabled={managing || unassigned}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 disabled:opacity-60"
            >
              {PRIORITIES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-sm">
            <span className="font-medium text-gray-700">Team</span>
            <select
              value={ticket.team_id ?? ''}
              onChange={(event) =>
                void handleManage({ team_id: event.target.value || null })
              }
              disabled={managing || unassigned}
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 disabled:opacity-60"
            >
              <option value="">No team</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          {unassigned ? (
            <Button type="button" onClick={() => void handleClaim()} disabled={managing}>
              {managing ? 'Claiming…' : 'Claim Ticket'}
            </Button>
          ) : (
            <Button
              type="button"
              onClick={() => void handleManage({ assigned_to: user?.id ?? '' })}
              disabled={managing || isMine}
            >
              {managing ? 'Updating…' : 'Assign to me'}
            </Button>
          )}
        </div>

        {manageError && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {manageError}
          </p>
        )}
        {manageSuccess && (
          <p role="status" className="mt-3 text-sm text-green-700">
            {manageSuccess}
          </p>
        )}
      </section>

      <section
        aria-label="Conversation"
        className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm"
      >
        <h2 className="text-lg font-semibold text-gray-900">Conversation</h2>
        {replies.length === 0 ? (
          <p className="mt-3 text-sm text-gray-600">No replies yet.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {replies.map((reply) => {
              const isInternal = reply.is_internal_note
              const isMe = reply.author_id === user?.id
              const authorName = isMe
                ? 'You (staff)'
                : reply.profiles?.full_name || reply.profiles?.email || 'Staff/User'
              return (
                <li
                  key={reply.id}
                  className={
                    isInternal
                      ? 'rounded-lg border border-purple-300 bg-purple-50 p-3'
                      : isMe
                        ? 'rounded-lg border border-blue-200 bg-blue-50 p-3'
                        : 'rounded-lg border border-gray-200 bg-gray-50 p-3'
                  }
                >
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium text-gray-800">{authorName}</span>
                    {isInternal && (
                      <span className="rounded-full bg-purple-200 px-2 py-0.5 text-xs font-medium text-purple-800">
                        Internal note
                      </span>
                    )}
                    <span className="text-gray-500">{formatDate(reply.created_at)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-gray-800">{reply.message}</p>
                </li>
              )
            })}
          </ul>
        )}

        <form onSubmit={handleReply} className="mt-6 space-y-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setReplyMode('public')}
              aria-pressed={replyMode === 'public'}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                replyMode === 'public'
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Public Reply
            </button>
            <button
              type="button"
              onClick={() => setReplyMode('internal')}
              aria-pressed={replyMode === 'internal'}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                replyMode === 'internal'
                  ? 'bg-purple-600 text-white'
                  : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
              }`}
            >
              Internal Note
            </button>
          </div>
          <label
            className="block text-sm font-medium text-gray-700"
            htmlFor="staff-reply"
          >
            {replyMode === 'internal' ? 'Internal note' : 'Public reply'}
          </label>
          <textarea
            id="staff-reply"
            rows={3}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            className="block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 placeholder:text-gray-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600"
            placeholder={
              replyMode === 'internal'
                ? 'Internal note (not visible to the customer)…'
                : 'Write a public reply…'
            }
          />
          {replyError && (
            <p role="alert" className="text-sm text-red-600">
              {replyError}
            </p>
          )}
          {replySuccess && (
            <p role="status" className="text-sm text-green-700">
              {replySuccess}
            </p>
          )}
          <Button type="submit" disabled={submitting}>
            {submitting ? 'Sending…' : replyMode === 'internal' ? 'Add internal note' : 'Send reply'}
          </Button>
        </form>
      </section>

      <section
        aria-label="Attachments"
        className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Attachments</h2>
          <label className="inline-flex cursor-pointer items-center rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700">
            {uploading ? 'Uploading…' : 'Upload file'}
            <input
              type="file"
              className="hidden"
              onChange={(event) => void handleUpload(event)}
              disabled={uploading}
              accept=".pdf,.jpg,.jpeg,.png,.webp,.txt"
            />
          </label>
        </div>

        {uploading && (
          <p className="mt-3 text-sm text-gray-700">Uploading…</p>
        )}
        {uploadSuccess && (
          <p role="status" className="mt-3 text-sm text-green-700">
            {uploadSuccess}
          </p>
        )}
        {uploadError && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {uploadError}
          </p>
        )}
        {downloadError && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            {downloadError}
          </p>
        )}

        <p className="mt-2 text-xs text-gray-500">
          Allowed: PDF, JPEG, PNG, WEBP, and plain text, up to 10 MB. Files are
          private. Attachments linked to internal notes are marked “Internal” and
          are not visible to customers.
        </p>

        {attachments.length === 0 ? (
          <p className="mt-4 text-sm text-gray-600">No attachments yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-gray-200">
            {attachments.map((attachment) => {
              const reply = attachment.reply_id
                ? replies.find((r) => r.id === attachment.reply_id)
                : undefined
              const isInternal = reply?.is_internal_note ?? false
              const isDownloading = downloadingId === attachment.id
              return (
                <li
                  key={attachment.id}
                  className="flex flex-wrap items-center justify-between gap-2 py-3"
                >
                  <div>
                    <p className="font-medium text-gray-900">{attachment.file_name}</p>
                    <p className="text-sm text-gray-500">
                      {attachment.mime_type} · {formatBytes(attachment.file_size)} ·{' '}
                      {formatDate(attachment.created_at)}
                      {isInternal ? ' · Internal note' : ''}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleDownload(attachment)}
                    disabled={isDownloading}
                  >
                    {isDownloading ? 'Preparing…' : 'Download'}
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section aria-label="History" className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-gray-900">History</h2>
        {history.length === 0 ? (
          <p className="mt-3 text-sm text-gray-600">No history yet.</p>
        ) : (
          <ol className="mt-3 space-y-3">
            {history.map((entry) => (
              <li key={entry.id} className="border-l-2 border-gray-200 pl-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium text-gray-900">{entry.action}</span>
                  <span className="text-gray-500">{formatDate(entry.created_at)}</span>
                  <span className="text-gray-500">
                    Actor: {actorLabel(entry.actor_id, entry.profiles)}
                  </span>
                </div>
                <div className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                  <JsonBlock label="Previous" value={entry.old_value} />
                  <JsonBlock label="New" value={entry.new_value} />
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}

function actorLabel(
  actorId: string | null,
  profile: { full_name: string | null; email: string | null } | null | undefined,
): string {
  if (!actorId) return 'System'
  if (profile?.full_name) return profile.full_name
  if (profile?.email) return profile.email
  return 'User'
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm font-medium text-gray-500">{label}</dt>
      <dd className="mt-1 text-sm text-gray-900">{value}</dd>
    </div>
  )
}

function JsonBlock({ label, value }: { label: string; value: unknown | null }) {
  return (
    <div>
      <dt className="text-xs font-medium text-gray-500">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap rounded bg-gray-50 p-2 text-xs text-gray-800">
        {prettyJson(value)}
      </dd>
    </div>
  )
}
