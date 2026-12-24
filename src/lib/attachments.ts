import { supabase } from './supabase'
import type { TicketAttachment } from '@/types'

export const MAX_FILE_SIZE = 10 * 1024 * 1024 // 10 MB, matches the bucket limit.

export const ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'text/plain',
] as const

export type AllowedMime = (typeof ALLOWED_MIME_TYPES)[number]

export interface UploadResult {
  ok: boolean
  error: string | null
}

export function isAllowedMime(mime: string): mime is AllowedMime {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(mime)
}

export function validateFile(file: File): string | null {
  if (!file) return 'Please choose a file.'
  if (file.size === 0) return 'The selected file is empty.'
  if (file.size > MAX_FILE_SIZE) {
    return `File is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum size is 10 MB.`
  }
  if (!isAllowedMime(file.type)) {
    return `Unsupported file type (${file.type || 'unknown'}). Allowed: PDF, JPEG, PNG, WEBP, and plain text.`
  }
  return null
}

function safeFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? 'attachment'
  const cleaned = base.replace(/[^\w.-]+/g, '_').replace(/^\.+/, '')
  return cleaned.length > 0 ? cleaned : 'attachment'
}

export function storagePathFor(ticketId: string, fileName: string): string {
  return `${ticketId}/${safeFileName(fileName)}`
}

export interface InsertAttachmentInput {
  ticketId: string
  replyId: string | null
  fileName: string
  mimeType: string
  fileSize: number
  storagePath: string
}

/**
 * Inserts the metadata row first (row-first flow). The client cannot set
 * uploaded_by; RLS/auth.uid() fills it via the policy's WITH CHECK requiring
 * uploaded_by = auth.uid(). We omit uploaded_by so the server default/trigger
 * path applies; if the API requires it, the caller should pass the user id.
 */
export async function insertAttachmentMetadata(
  input: InsertAttachmentInput,
  uploadedBy: string,
): Promise<{ data: string | null; error: string | null }> {
  const { data, error } = await supabase
    .from('ticket_attachments')
    .insert({
      ticket_id: input.ticketId,
      reply_id: input.replyId,
      uploaded_by: uploadedBy,
      file_name: input.fileName,
      storage_path: input.storagePath,
      mime_type: input.mimeType,
      file_size: input.fileSize,
    })
    .select('id')
    .single()

  if (error) return { data: null, error: error.message }
  return { data: (data as { id: string }).id ?? null, error: null }
}

/** Best-effort metadata cleanup. The schema grants no DELETE to clients, so this
 *  may be blocked by RLS; callers should surface a clear message if it fails. */
export async function deleteAttachmentMetadata(
  attachmentId: string,
): Promise<{ error: string | null }> {
  const { error } = await supabase
    .from('ticket_attachments')
    .delete()
    .eq('id', attachmentId)
  return { error: error?.message ?? null }
}

/**
 * Uploads a file to the private bucket at {ticket_id}/{filename}.
 * The storage INSERT policy requires the matching metadata row to exist and the
 * caller to be the uploader with create rights, hence row-first ordering.
 */
export async function uploadFileToBucket(
  storagePath: string,
  file: File,
): Promise<UploadResult> {
  const { error } = await supabase.storage
    .from('ticket-attachments')
    .upload(storagePath, file, {
      contentType: file.type,
      upsert: false,
      cacheControl: '3600',
    })
  if (error) return { ok: false, error: error.message }
  return { ok: true, error: null }
}

/**
 * Creates a short-lived signed URL for a private object. Fall back to a
 * authenticated download if signing is unavailable.
 */
export async function getSignedUrl(
  storagePath: string,
  expiresInSeconds = 300,
): Promise<{ url: string | null; error: string | null }> {
  const { data, error } = await supabase.storage
    .from('ticket-attachments')
    .createSignedUrl(storagePath, expiresInSeconds)
  if (error || !data?.signedUrl) {
    return { url: null, error: error?.message ?? 'Could not create a download link.' }
  }
  return { url: data.signedUrl, error: null }
}

/** Authenticated download (returns a blob) as a fallback/alternative. */
export async function downloadFile(
  storagePath: string,
): Promise<{ blob: Blob | null; error: string | null }> {
  const { data, error } = await supabase.storage
    .from('ticket-attachments')
    .download(storagePath)
  if (error || !data) return { blob: null, error: error?.message ?? 'Download failed.' }
  return { blob: data, error: null }
}

export type DownloadAttachmentResult =
  | { ok: true; kind: 'signed-url'; url: string; fileName: string }
  | { ok: true; kind: 'blob'; blob: Blob; fileName: string }
  | { ok: false; error: string }

/**
 * Securely downloads an attachment from the private bucket: tries a short-lived
 * signed URL first and falls back to an authenticated object download. RLS/Storage
 * authorization is enforced server-side; this never uses the service-role key and
 * never makes the bucket public. Returns a clear error on failure so callers can
 * surface it to the user.
 */
export async function downloadAttachment(
  attachment: Pick<TicketAttachment, 'storage_path' | 'file_name'>,
): Promise<DownloadAttachmentResult> {
  try {
    const signed = await getSignedUrl(attachment.storage_path)
    if (signed.url) {
      return { ok: true, kind: 'signed-url', url: signed.url, fileName: attachment.file_name }
    }
    const downloaded = await downloadFile(attachment.storage_path)
    if (!downloaded.blob) {
      return { ok: false, error: downloaded.error ?? 'Download failed.' }
    }
    return { ok: true, kind: 'blob', blob: downloaded.blob, fileName: attachment.file_name }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Download failed.' }
  }
}

/** Triggers a browser save for a signed URL or blob. */
export function saveDownload(result:
  | { kind: 'signed-url'; url: string; fileName: string }
  | { kind: 'blob'; blob: Blob; fileName: string }) {
  if (result.kind === 'signed-url') {
    const a = document.createElement('a')
    a.href = result.url
    a.download = result.fileName
    document.body.appendChild(a)
    a.click()
    a.remove()
    return
  }
  const url = URL.createObjectURL(result.blob)
  const a = document.createElement('a')
  a.href = url
  a.download = result.fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export function attachmentToRecord(
  row: Partial<TicketAttachment> & { file_name: string; mime_type: string; file_size: number; created_at: string },
): TicketAttachment {
  return {
    id: row.id ?? '',
    ticket_id: row.ticket_id ?? '',
    reply_id: row.reply_id ?? null,
    uploaded_by: row.uploaded_by ?? '',
    file_name: row.file_name,
    mime_type: row.mime_type,
    file_size: row.file_size,
    created_at: row.created_at,
    storage_path: row.storage_path ?? '',
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function isInternalAttachment(
  attachment: Pick<TicketAttachment, 'reply_id'>,
  repliesById: Map<string, { is_internal_note: boolean }>,
): boolean {
  if (!attachment.reply_id) return false
  return repliesById.get(attachment.reply_id)?.is_internal_note ?? false
}
