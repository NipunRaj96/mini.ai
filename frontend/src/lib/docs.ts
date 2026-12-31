/**
 * Docs API: list/delete for RAG documents mirror the keys.ts/mcpServers.ts
 * apiFetch style. Upload is multipart, which apiFetch can't do (it hardcodes
 * JSON Content-Type — see api.ts's buildAuthHeaders) — so uploadDocument makes
 * its own fetch call, reusing api.ts's base URL, bearer token, error shape and
 * 401-refresh-retry building blocks instead of duplicating that logic.
 */
import { reportResponse, reportUnreachable } from './outage'
import { API_BASE, ApiError, AuthError, apiFetch, getAccessToken, refreshAccessToken } from './api'

// Mirrors app/modules/docs/models.py's DocumentStatus enum values exactly.
export type DocumentStatus = 'pending' | 'processing' | 'ready' | 'failed'

export interface Document {
  id: string
  filename: string
  content_type: string
  status: DocumentStatus
  error_message: string | null
  /** 0-100 while the server reads and embeds the file. */
  progress: number
  created_at: string
}

export function listDocuments(): Promise<Document[]> {
  return apiFetch<Document[]>('/api/v1/docs')
}

export function deleteDocument(id: string): Promise<void> {
  return apiFetch<void>(`/api/v1/docs/${id}`, { method: 'DELETE' })
}

/** XHR rather than fetch: it is the only browser API that reports upload progress. */
function postFile(file: File, onProgress?: (percent: number) => void, signal?: AbortSignal): Promise<{ status: number; statusText: string; body: string }> {
  return new Promise((resolve, reject) => {
    const form = new FormData()
    form.append('file', file)
    const xhr = new XMLHttpRequest()
    xhr.open('POST', `${API_BASE}/api/v1/docs`)
    const token = getAccessToken()
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    // No Content-Type set here -- the browser fills in multipart/form-data with
    // the correct boundary itself; setting it manually would break the boundary.
    if (onProgress) {
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(Math.round((e.loaded / e.total) * 100))
    }
    xhr.onload = () => {
      if (xhr.status === 503) void reportResponse(new Response(xhr.responseText, { status: 503 }), true)
      resolve({ status: xhr.status, statusText: xhr.statusText, body: xhr.responseText })
    }
    xhr.onerror = () => {
      void reportUnreachable(`${API_BASE}/health`, true)
      reject(new Error('network error'))
    }
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'))
    signal?.addEventListener('abort', () => xhr.abort())
    xhr.send(form)
  })
}

export async function uploadDocument(
  file: File,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal,
): Promise<Document> {
  let res = await postFile(file, onProgress, signal)

  if (res.status === 401) {
    try {
      await refreshAccessToken(true)
    } catch {
      throw new AuthError()
    }
    res = await postFile(file, onProgress, signal)
  }

  if (res.status < 200 || res.status >= 300) {
    let message = res.statusText || 'Failed to upload document'
    try {
      const body = JSON.parse(res.body) as { detail?: string }
      if (typeof body.detail === 'string') message = body.detail
    } catch {
      // No/invalid JSON body -- fall back to statusText above.
    }
    throw new ApiError(res.status, [{ message }])
  }

  return JSON.parse(res.body) as Document
}
