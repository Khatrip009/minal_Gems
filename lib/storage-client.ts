/**
 * Client for the minalgems_assets service (Express port 4900 / Caddy files.minalgem.com).
 *
 * Backend routes (routes/index.js):
 *   POST   /api/v1/upload   — multipart with `folder` + `file` fields, Bearer auth
 *   DELETE /api/v1/delete   — JSON body { url }, Bearer auth
 */

import { createClient } from '@/lib/supabase/client'

const LEGACY_HOSTS_PATTERN =
  /^https?:\/\/(storage\.minalgem\.com|api\.minalgems\.com|files\.minalgems\.com|files\.minalgem\.com)(?=\/|$)/i

function getStorageBase(): string {
  const fallback =
    process.env.NODE_ENV === 'production'
      ? 'https://files.minalgem.com'
      : 'http://localhost:4900'

  const raw = (
    process.env.NEXT_PUBLIC_STORAGE_URL ??
    process.env.NEXT_STORAGE_URL ??
    fallback
  )
    .trim()
    .replace(/\/$/, '')

  // Normalize any legacy host configured in env to files.minalgem.com
  const normalizedHost = raw.replace(
    LEGACY_HOSTS_PATTERN,
    'https://files.minalgem.com',
  )

  // Avoid mixed-content errors when the page is loaded over HTTPS
  if (
    typeof window !== 'undefined' &&
    window.location.protocol === 'https:' &&
    normalizedHost.startsWith('http://') &&
    !normalizedHost.includes('localhost') &&
    !normalizedHost.includes('127.0.0.1')
  ) {
    return normalizedHost.replace(/^http:\/\//, 'https://')
  }

  return normalizedHost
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
 * Upload a single file. Returns the normalized public URL on files.minalgem.com.
 * Appends `folder` before `file` so Multer diskStorage sees `req.body.folder`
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

  return resolveAssetUrl(raw)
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
 * Resolve any stored asset path or legacy URL to an absolute URL on the active storage host.
 *
 * Handles:
 *   1. Legacy hosts:   https://storage.minalgem.com/products/x.png -> https://files.minalgem.com/products/x.png
 *   2. Dev localhost:  http://localhost:4900/products/x.png        -> https://files.minalgem.com/products/x.png (on HTTPS)
 *   3. Root-relative:  /products/x.png                             -> https://files.minalgem.com/products/x.png
 *   4. Bare-relative:  products/x.png                              -> https://files.minalgem.com/products/x.png
 *   5. External URLs:  https://ssfyymkktkjbptyjeafz.supabase.co/.. -> unchanged
 */
export function resolveAssetUrl(raw: string | null | undefined): string {
  if (!raw) return ''
  let trimmed = raw.trim().replace(/\\/g, '/')
  if (!trimmed) return ''

  const storageBase = getStorageBase()

  // Rewrite legacy/alias storage domains to the active storageBase
  trimmed = trimmed.replace(LEGACY_HOSTS_PATTERN, storageBase)

  // Rewrite localhost:4900 URLs when running against a non-localhost storageBase
  if (
    !storageBase.includes('localhost') &&
    /^http:\/\/(localhost|127\.0\.0\.1):4900(?=\/|$)/i.test(trimmed)
  ) {
    trimmed = trimmed.replace(
      /^http:\/\/(localhost|127\.0\.0\.1):4900/i,
      storageBase,
    )
  }

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed
  }

  return trimmed.startsWith('/')
    ? `${storageBase}${trimmed}`
    : `${storageBase}/${trimmed}`
}

/**
 * Inverse of resolveAssetUrl: strip any owned storage base so the DB stores a
 * portable relative path (e.g. "products/x.png").
 * External URLs (such as legacy Supabase bucket links) are preserved as-is.
 */
export function toStoragePath(url: string): string {
  if (!url) return ''
  const normalized = url.trim().replace(/\\/g, '/')
  const storageBase = getStorageBase()

  if (normalized.startsWith(storageBase)) {
    return normalized.slice(storageBase.length).replace(/^\//, '')
  }

  if (LEGACY_HOSTS_PATTERN.test(normalized)) {
    return normalized.replace(LEGACY_HOSTS_PATTERN, '').replace(/^\//, '')
  }

  if (/^http:\/\/(localhost|127\.0\.0\.1):4900(?=\/|$)/i.test(normalized)) {
    return normalized
      .replace(/^http:\/\/(localhost|127\.0\.0\.1):4900/i, '')
      .replace(/^\//, '')
  }

  return normalized
}