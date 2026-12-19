/**
 * Client for the minalgems_assets service (Express, port 4900 dev / files.minalgem.com prod).
 *
 * Backend routes (routes/index.js):
 *   POST   /api/v1/upload   — multipart with `folder` + `file` fields, Bearer auth
 *   DELETE /api/v1/delete   — JSON body { url }, Bearer auth
 */

import { createClient } from '@/lib/supabase/client'

function getStorageBase(): string {
  const raw = (
    process.env.NEXT_PUBLIC_STORAGE_URL ??
    process.env.NEXT_STORAGE_URL ??
    'http://localhost:4900'
  ).replace(/\/$/, '')

  // Avoid mixed-content errors when the app runs on HTTPS in production
  if (
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    raw.startsWith('http://') &&
    !raw.includes('localhost') &&
    !raw.includes('127.0.0.1')
  ) {
    return raw.replace(/^http:\/\//, 'https://')
  }

  return raw
}

const UPLOAD_PATH =
  process.env.NEXT_PUBLIC_STORAGE_UPLOAD_PATH ??
  process.env.NEXT_STORAGE_UPLOAD_PATH ??
  '/api/v1/upload'

const DELETE_PATH =
  process.env.NEXT_PUBLIC_STORAGE_DELETE_PATH ??
  process.env.NEXT_STORAGE_DELETE_PATH ??
  '/api/v1/delete'

type UploadResponse = {
  success?: boolean
  url?: string
  path?: string
  filename?: string
  error?: string
}

/**
 * Fetch the current Supabase access token from the browser session.
 * Returns null if the user is not authenticated.
 */
async function getAccessToken(): Promise<string | null> {
  try {
    const supabase = createClient()
    const {
      data: { session },
    } = await supabase.auth.getSession()
    return session?.access_token ?? null
  } catch {
    return null
  }
}

/**
 * Upload a single file. Returns the full public URL.
 * Always sends `folder` before `file` so Multer diskStorage sees `req.body.folder`
 * and upload.controller.js passes its required folder check.
 */
export async function uploadImage(
  file: File,
  folder: string = 'general',
): Promise<string> {
  const storageBase = getStorageBase()
  const formData = new FormData()
  formData.append('folder', folder.trim() || 'general')
  formData.append('file', file)

  const token = await getAccessToken()
  const headers: Record<string, string> = {}
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${storageBase}${UPLOAD_PATH}`, {
    method: 'POST',
    body: formData,
    headers,
  })

  const contentType = res.headers.get('content-type') ?? ''
  if (!contentType.includes('application/json')) {
    throw new Error(
      `Upload failed (${res.status}) — server returned non-JSON response`,
    )
  }

  const data: UploadResponse = await res.json()

  if (!res.ok || data.error) {
    throw new Error(data.error ?? `Upload failed (${res.status})`)
  }

  const raw = data.url ?? data.path ?? data.filename
  if (!raw) {
    throw new Error(
      'Upload succeeded but server did not return url/path/filename',
    )
  }

  const normalized = raw.replace(/\\/g, '/')
  if (normalized.startsWith('http://') || normalized.startsWith('https://')) {
    return normalized
  }

  const normalizedPath = normalized.startsWith('/')
    ? normalized
    : `/${normalized}`
  return `${storageBase}${normalizedPath}`
}

/**
 * Delete an uploaded file via DELETE /api/v1/delete.
 * Best-effort — silently no-ops on failure. Orphans are cheap.
 */
export async function deleteImage(publicUrl: string): Promise<void> {
  if (!publicUrl) return

  const storageBase = getStorageBase()
  const fullUrl = resolveAssetUrl(publicUrl)
  const token = await getAccessToken()
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  }
  if (token) headers['Authorization'] = `Bearer ${token}`

  const relativePath = fullUrl.startsWith(storageBase)
    ? fullUrl.slice(storageBase.length)
    : fullUrl

  try {
    await fetch(`${storageBase}${DELETE_PATH}`, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({ url: fullUrl, path: relativePath }),
    })
  } catch {
    // Ignore — orphan cleanup is not critical
  }
}

/**
 * Resolve a stored asset path to an absolute URL the browser can load.
 *
 * Handles all three formats found in product_assets.url:
 *   1. Absolute:       http://files.minalgem.com/products/x.png -> normalized
 *   2. Root-relative:  /products/x.png                         -> STORAGE_BASE + path
 *   3. Bare-relative:  products/x.png  (legacy rows)           -> STORAGE_BASE + "/" + path
 */
export function resolveAssetUrl(raw: string | null | undefined): string {
  if (!raw) return ''
  const trimmed = raw.trim().replace(/\\/g, '/')
  if (!trimmed) return ''

  const storageBase = getStorageBase()

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    if (
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      trimmed.startsWith('http://files.minalgem.com')
    ) {
      return trimmed.replace(/^http:\/\//, 'https://')
    }
    return trimmed
  }

  return trimmed.startsWith('/')
    ? `${storageBase}${trimmed}`
    : `${storageBase}/${trimmed}`
}

/**
 * Inverse of resolveAssetUrl: strip the storage base so the DB stores a
 * portable relative path (matching your existing legacy rows).
 */
export function toStoragePath(url: string): string {
  if (!url) return ''
  const normalized = url.trim().replace(/\\/g, '/')
  const storageBase = getStorageBase()

  if (normalized.startsWith(storageBase)) {
    return normalized.slice(storageBase.length).replace(/^\//, '')
  }

  // Also strip http/https variant of the configured host so protocol differences don't leak full URLs into DB
  const altBase = storageBase.startsWith('https://')
    ? storageBase.replace(/^https:\/\//, 'http://')
    : storageBase.replace(/^http:\/\//, 'https://')

  if (normalized.startsWith(altBase)) {
    return normalized.slice(altBase.length).replace(/^\//, '')
  }

  return normalized
}