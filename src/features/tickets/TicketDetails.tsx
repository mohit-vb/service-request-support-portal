import { useEffect, useRef, useState, type FormEvent, type ChangeEvent } from 'react'
import { Link, useParams } from 'react-router'
import { useAuth } from '@/context/AuthContext'
import { supabase } from '@/lib/supabase'
import { Button } from '@/components/ui/Button'
import {
  MAX_FILE_SIZE,
  attachmentToRecord,
  deleteAttachmentMetadata,
  downloadAttachment,
  insertAttachmentMetadata,
  saveDownload,
  storagePathFor,
  uploadFileToBucket,
  validateFile,
} from '@/lib/attachments'
import type { TicketAttachment, TicketDetail, TicketReply } from '@/types'

function formatDate(value: string | null | undefined): string {
  if (!value) return '—'
  try {
    return new Date(value).toLocaleString()
  } catch {
    return value
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export default function TicketDetails() {
  const { ticketId } = useParams<{ ticketId: string }>()
  const { user, loading: authLoading } = useAuth()

  const [ticket, setTicket] = useState<TicketDetail | null>(null)
  const [categoryName, setCategoryName] = useState<string | null>(null)
  const [replies, setReplies] = useState<TicketReply[]>([])
  const [attachments, setAttachments] = useState<TicketAttachment[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [threadError, setThreadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const [message, setMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)
  // Synchronous guard so rapid double-submits can't race ahead of re-render.
  const submittingRef = useRef(false)
  const [replyError, setReplyError] = useState<string | null>(null)
  const [replySuccess, setReplySuccess] = useState<string | null>(null)

  const [uploading, setUploading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null)
  const [downloadingId, setDownloadingId] = useState<string | null>(null)
  const [downloadError, setDownloadError] = useState<string | null>(null)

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
          'id, reference, subject, description, priority, status, customer_id, category_id, created_at, updated_at',
        )
        .eq('id', ticketId)
        .maybeSingle()

      // RLS hides tickets the customer does not own, so a null ticket here
      // means either it does not exist or the customer may not view it.
      if (ticketError) {
        setError(ticketError.message)
        setTicket(null)
        setLoading(false)
        return
      }
      if (!ticketData) {
        setTicket(null)
        setLoading(false)
        return
      }

      const { category_id } = ticketData
      const { data: categoryData } = await supabase
        .from('categories')
        .select('name')
        .eq('id', category_id)
        .maybeSingle()

      // Public replies only (the customer conversation never includes internal
      // notes). Their IDs are reused below to scope attachment metadata so the
      // customer request never retrieves internal-note attachments at all.
      const { data: publicReplies, error: repliesError } = await supabase
        .from('ticket_replies')
        .select('id, message, created_at, author_id')
        .eq('ticket_id', ticketId)
        .eq('is_internal_note', false)
        .order('created_at', { ascending: true })

      if (repliesError) setThreadError(repliesError.message)

      const publicReplyIds = (publicReplies ?? []).map((reply) => reply.id)

      // Attachment metadata: ticket-level attachments (reply_id IS NULL) plus
      // attachments linked to public replies only. Internal-note attachments are
      // excluded server-side and are never fetched. Defense in depth: RLS also
      // restricts these rows to the customer via can_view_attachment.
      let attachmentsQuery = supabase
        .from('ticket_attachments')
        .select(
          'id, ticket_id, reply_id, uploaded_by, file_name, mime_type, file_size, created_at, storage_path',
        )
        .eq('ticket_id', ticketId)

      if (publicReplyIds.length > 0) {
        attachmentsQuery = attachmentsQuery.or(
          `reply_id.is.null,reply_id.in.(${publicReplyIds.join(',')})`,
        )
      } else {
        attachmentsQuery = attachmentsQuery.is('reply_id', null)
      }

      const { data: attachmentRows, error: attachmentsError } = await attachmentsQuery
        .order('created_at', { ascending: true })

      if (attachmentsError)
        setThreadError((prev) => prev ?? attachmentsError.message)

      setTicket(ticketData as unknown as TicketDetail)
      setCategoryName(categoryData?.name ?? null)
      setReplies((publicReplies ?? []) as TicketReply[])
      setAttachments((attachmentRows ?? []).map(attachmentToRecord))
      setLoading(false)
    }

    void load()
  }, [ticketId, reloadKey])

  async function handleReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setReplyError(null)
    setReplySuccess(null)

    if (!user?.id) return
    if (!message.trim()) {
      setReplyError('Please write a reply before sending.')
      return
    }
    if (submittingRef.current) return

    setSubmitting(true)
    submittingRef.current = true
    try {
      const { error } = await supabase.from('ticket_replies').insert({
        ticket_id: ticketId,
        author_id: user.id,
        message: message.trim(),
        is_internal_note: false,
      })
      if (error) {
        setReplyError(error.message)
        return
      }
      setMessage('')
      setReplySuccess('Your reply was posted.')
      setReloadKey((key) => key + 1)
    } catch (err) {
      setReplyError(
        err instanceof Error
          ? err.message
          : 'Something went wrong while posting your reply. Please try again.',
      )
    } finally {
      setSubmitting(false)
      submittingRef.current = false
    }
  }

  async function handleUpload(event: ChangeEvent<HTMLInputElement>) {
    setUploadError(null)
    setUploadSuccess(null)
    const file = event.target.files?.[0]
    // Reset so selecting the same file again still fires change.
    event.target.value = ''
    if (!file) return
    if (!user?.id || !ticketId) return
    if (!isOwner) {
      setUploadError('You can only attach files to your own tickets.')
      return
    }

    const validationError = validateFile(file)
    if (validationError) {
      setUploadError(validationError)
      return
    }
    // Double-check size/mime (validateFile already covers this).
    if (file.size > MAX_FILE_SIZE) {
      setUploadError('File is too large. Maximum size is 10 MB.')
      return
    }

    const fileName = file.name
    const path = storagePathFor(ticketId, fileName)

    setUploading(true)
    setUploadProgress(0)
    try {
      // Row-first: insert metadata, then upload the object. If the object upload
      // fails, attempt to remove the metadata row (may be blocked by RLS, since
      // ticket_attachments has no client DELETE policy; we surface that clearly).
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
        setUploadError(
          insertError ?? 'Could not record the attachment. Nothing was uploaded.',
        )
        setUploadProgress(null)
        return
      }

      const upload = await uploadFileToBucket(path, file)
      setUploadProgress(100)
      if (!upload.ok) {
        const cleanup = await deleteAttachmentMetadata(attachmentId)
        setUploadError(
          `Upload failed: ${upload.error}.` +
            (cleanup.error
              ? ' The metadata row could not be removed automatically (remove it from the database or retry later).'
              : ' The metadata row was removed.'),
        )
        setUploadProgress(null)
        return
      }

      setUploadSuccess(`"${fileName}" was uploaded successfully.`)
      setReloadKey((key) => key + 1)
    } catch (err) {
      setUploadError(
        err instanceof Error
          ? err.message
          : 'Something went wrong while uploading the file.',
      )
      setUploadProgress(null)
    } finally {
      setUploading(false)
    }
  }

  async function handleDownload(attachment: TicketAttachment) {
    setDownloadError(null)
    setDownloadingId(attachment.id)
    try {
      const result = await downloadAttachment(attachment)
      if (!result.ok) {
        setDownloadError(
          `Could not download "${attachment.file_name}": ${result.error}`,
        )
        return
      }
      saveDownload(result)
    } catch (err) {
      setDownloadError(
        `Could not download "${attachment.file_name}": ${
          err instanceof Error ? err.message : 'Download failed.'
        }`,
      )
    } finally {
      setDownloadingId(null)
    }
  }

  if (authLoading) {
    return (
      <div className="p-6">
        <p className="text-sm text-gray-600">Loading…</p>
      </div>
    )
  }

  if (!ticketId) {
    return (
      <div className="p-6">
        <p className="text-gray-900">Invalid ticket.</p>
        <Link to="/customer" className="mt-2 inline font-medium text-blue-600 hover:text-blue-500">
          Back to my tickets
        </Link>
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

  if (error) {
    return (
      <div className="p-6">
        <h1 className="text-xl font-bold text-gray-900">Could not load ticket</h1>
        <p role="alert" className="mt-2 text-red-600">
          {error}
        </p>
        <Link to="/customer" className="mt-4 inline font-medium text-blue-600 hover:text-blue-500">
          Back to my tickets
        </Link>
      </div>
    )
  }

  if (!ticket) {
    return (
      <div className="p-6">
        <h1 className="text-xl font-bold text-gray-900">Ticket not found</h1>
        <p className="mt-2 text-gray-600">
          This ticket does not exist, or you do not have permission to view it.
        </p>
        <Link to="/customer" className="mt-4 inline font-medium text-blue-600 hover:text-blue-500">
          Back to my tickets
        </Link>
      </div>
    )
  }

  const isOwner = ticket.customer_id === user?.id

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/customer"
          className="text-sm font-medium text-blue-600 hover:text-blue-500"
        >
          ← Back to my tickets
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
          <Field label="Category" value={categoryName ?? 'Unknown'} />
          <Field label="Priority" value={ticket.priority} />
          <Field label="Status" value={ticket.status} />
          <Field label="Created" value={formatDate(ticket.created_at)} />
          <Field label="Last updated" value={formatDate(ticket.updated_at)} />
          <Field label="Requester" value={isOwner ? 'You' : 'Customer'} />
        </dl>
        <div className="mt-6">
          <h3 className="text-sm font-medium text-gray-700">Description</h3>
          <p className="mt-1 whitespace-pre-wrap text-gray-800">{ticket.description}</p>
        </div>
      </section>

      <section
        aria-label="Conversation"
        className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm"
      >
        <h2 className="text-lg font-semibold text-gray-900">Conversation</h2>
        {threadError && (
          <p role="alert" className="mt-3 text-sm text-red-600">
            Could not load replies: {threadError}
          </p>
        )}
        {replies.length === 0 ? (
          <p className="mt-3 text-sm text-gray-600">
            No replies yet. Start the conversation below.
          </p>
        ) : (
          <ul className="mt-4 space-y-3">
            {replies.map((reply) => {
              const isCustomer = reply.author_id === user?.id
              return (
                <li
                  key={reply.id}
                  className={
                    isCustomer
                      ? 'rounded-lg border border-blue-200 bg-blue-50 p-3'
                      : 'rounded-lg border border-gray-200 bg-gray-50 p-3'
                  }
                >
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span
                      className={`font-medium ${
                        isCustomer ? 'text-blue-700' : 'text-gray-700'
                      }`}
                    >
                      {isCustomer ? 'You (customer)' : 'Staff'}
                    </span>
                    <span className="text-gray-500">{formatDate(reply.created_at)}</span>
                  </div>
                  <p className="mt-1 whitespace-pre-wrap text-gray-800">{reply.message}</p>
                </li>
              )
            })}
          </ul>
        )}

        <form onSubmit={handleReply} className="mt-6 space-y-3">
          <label
            className="block text-sm font-medium text-gray-700"
            htmlFor="reply"
          >
            Reply
          </label>
          <textarea
            id="reply"
            rows={3}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            className="block w-full rounded-md border border-gray-300 px-3 py-2 text-gray-900 placeholder:text-gray-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600"
            placeholder="Write a public reply…"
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
            {submitting ? 'Sending…' : 'Send reply'}
          </Button>
        </form>
      </section>

      <section
        aria-label="Attachments"
        className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-gray-900">Attachments</h2>
          {isOwner && (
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
          )}
        </div>

        {uploading && (
          <div className="mt-3">
            <div className="flex items-center justify-between text-sm text-gray-700">
              <span>Uploading…</span>
              <span>{uploadProgress ?? 0}%</span>
            </div>
            <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-gray-100">
              <div
                className="h-full rounded-full bg-blue-600 transition-all"
                style={{ width: `${uploadProgress ?? 0}%` }}
              />
            </div>
          </div>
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
          stored privately; only authorized users can download them.
        </p>

        {attachments.length === 0 ? (
          <p className="mt-4 text-sm text-gray-600">
            No attachments yet.
            {isOwner ? ' Upload the first file above.' : ''}
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-gray-200">
            {attachments.map((attachment) => {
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
    </div>
  )
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm font-medium text-gray-500">{label}</dt>
      <dd className="mt-1 text-sm text-gray-900">{value}</dd>
    </div>
  )
}
