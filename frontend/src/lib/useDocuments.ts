import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from './api'
import { deleteDocument, listDocuments, uploadDocument, type Document } from './docs'

/** A file still on its way to the server (or one that never got there). */
export interface Upload {
  id: string
  name: string
  percent: number
  error?: string
}

const POLL_MS = 1500
// Sending the file counts for the first fifth of the bar; the server's own progress fills the rest.
const UPLOAD_SHARE = 20

export const isBusy = (d: Document) => d.status === 'pending' || d.status === 'processing'

/** One 0-100 number for a document that is not ready yet. */
export const docPercent = (d: Document) => Math.min(99, UPLOAD_SHARE + Math.round((d.progress * (100 - UPLOAD_SHARE)) / 100))
export const uploadPercent = (u: Upload) => Math.round((u.percent * UPLOAD_SHARE) / 100)

/** The user's documents, live: uploads report their percentage, and the list is
 * re-read while the server is still processing so a file turns ready on its own. */
export function useDocuments() {
  const [docs, setDocs] = useState<Document[]>([])
  const [uploads, setUploads] = useState<Upload[]>([])
  const alive = useRef(true)
  const controllers = useRef(new Map<string, AbortController>())

  const refresh = useCallback(
    () =>
      listDocuments()
        .then((all) => alive.current && setDocs(all))
        .catch(() => alive.current && setDocs((prev) => prev)),
    [],
  )

  useEffect(() => {
    alive.current = true
    void refresh()
    return () => {
      alive.current = false
    }
  }, [refresh])

  const busy = docs.some(isBusy)
  useEffect(() => {
    if (!busy) return
    const timer = window.setInterval(() => !document.hidden && void refresh(), POLL_MS)
    return () => window.clearInterval(timer)
  }, [busy, refresh])

  const patch = (id: string, change: Partial<Upload>) =>
    setUploads((prev) => prev.map((u) => (u.id === id ? { ...u, ...change } : u)))

  async function upload(files: File[]) {
    const entries = files.map((f) => ({ file: f, id: `${Date.now()}-${Math.random()}`, controller: new AbortController() }))
    entries.forEach((e) => controllers.current.set(e.id, e.controller))
    setUploads((prev) => [...prev, ...entries.map(({ file, id }) => ({ id, name: file.name, percent: 0 }))])
    // One at a time: one bad file shouldn't block the rest, and errors stay per file.
    for (const { file, id, controller } of entries) {
      if (controller.signal.aborted) continue
      try {
        await uploadDocument(file, (percent) => patch(id, { percent }), controller.signal)
        setUploads((prev) => prev.filter((u) => u.id !== id))
      } catch (err) {
        if (!controller.signal.aborted) {
          patch(id, { error: err instanceof ApiError ? err.message : `Couldn't upload ${file.name}. Try again.` })
        }
      }
      controllers.current.delete(id)
      await refresh()
    }
  }

  /** Stops a file that is still being sent, and takes it off the list. */
  function cancelUpload(id: string) {
    controllers.current.get(id)?.abort()
    setUploads((prev) => prev.filter((u) => u.id !== id))
  }

  async function remove(doc: Document): Promise<string | null> {
    try {
      await deleteDocument(doc.id)
    } catch (err) {
      return err instanceof ApiError ? err.message : 'Failed to delete document. Please try again.'
    }
    setDocs((prev) => prev.filter((d) => d.id !== doc.id))
    return null
  }

  const dismissUpload = (id: string) => setUploads((prev) => prev.filter((u) => u.id !== id))

  return { docs, uploads, upload, cancelUpload, remove, dismissUpload }
}
