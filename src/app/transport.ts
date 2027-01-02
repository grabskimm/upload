import type { BatchResponse, ErrorCode, ErrorResponse, FilesResponse, ManifestEntry, PeopleResponse } from '../shared/api'

/** A request that failed. The code is 'network' when no answer came back. */
export class RequestError extends Error {
  constructor(
    readonly code: ErrorCode | 'network',
    readonly status: number,
    message: string,
  ) {
    super(message)
  }

  get isTemporary(): boolean {
    return this.code === 'network' || this.status === 408 || this.status === 429 || this.status >= 500
  }
}

const NETWORK_MESSAGE = 'The connection was lost.'

function errorFrom(status: number, body: string): RequestError {
  try {
    const { error, message } = JSON.parse(body) as ErrorResponse
    if (error && message) return new RequestError(error, status, message)
  } catch {
    // Not from the Worker. Cloudflare's own error pages are HTML.
  }
  return new RequestError('server-error', status, 'Something went wrong. Please try again.')
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  let body: string
  try {
    response = await fetch(url, init)
    body = await response.text()
  } catch (error) {
    if (init?.signal?.aborted) throw error
    throw new RequestError('network', 0, NETWORK_MESSAGE)
  }
  if (!response.ok) throw errorFrom(response.status, body)
  return (body ? JSON.parse(body) : undefined) as T
}

/** A still picture of a video. */
export interface Poster {
  image: Blob
  /** Whole seconds. */
  duration: number
}

const STALLED_AFTER_MS = 60_000

export interface PutOptions {
  signal: AbortSignal
  onProgress: (sentBytes: number) => void
}

/** Everything the uploader needs from the server. Tests replace it. */
export interface Transport {
  createBatch(files: ManifestEntry[], signal: AbortSignal): Promise<BatchResponse>
  put(url: string, body: Blob, options: PutOptions): Promise<void>
  putPoster(id: string, poster: Poster, signal: AbortSignal): Promise<void>
  complete(id: string, signal: AbortSignal): Promise<void>
}

export const transport: Transport = {
  createBatch: (files, signal) =>
    requestJson('/api/batches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ files }),
      signal,
    }),

  putPoster: (id, { image, duration }, signal) =>
    requestJson(`/api/files/${id}/poster?duration=${duration}`, { method: 'PUT', body: image, signal }),

  complete: (id, signal) => requestJson(`/api/files/${id}/complete`, { method: 'POST', signal }),

  // XMLHttpRequest, because fetch can't report how much of a body has been sent.
  put: (url, body, { signal, onProgress }) =>
    new Promise((resolve, reject) => {
      const request = new XMLHttpRequest()
      let stalled: ReturnType<typeof setTimeout> | undefined
      const keepAlive = () => {
        clearTimeout(stalled)
        stalled = setTimeout(() => request.abort(), STALLED_AFTER_MS)
      }
      const abort = () => request.abort()

      request.upload.onprogress = (event) => {
        keepAlive()
        onProgress(event.loaded)
      }
      request.onload = () => {
        if (request.status >= 200 && request.status < 300) resolve()
        else reject(errorFrom(request.status, request.responseText))
      }
      request.onerror = () => reject(new RequestError('network', 0, NETWORK_MESSAGE))
      request.onabort = () =>
        reject(signal.aborted ? signal.reason : new RequestError('network', 0, NETWORK_MESSAGE))
      request.onloadend = () => {
        clearTimeout(stalled)
        signal.removeEventListener('abort', abort)
      }

      if (signal.aborted) return reject(signal.reason)
      signal.addEventListener('abort', abort)
      request.open('PUT', url)
      keepAlive()
      request.send(body)
    }),
}

/** Without a person, these are the files of whoever is signed in. Only admins can ask for someone else's. */
export const loadFiles = (personId: string | null, folder: string, cursor: string | null, signal?: AbortSignal) =>
  requestJson<FilesResponse>(`${personId ? `/api/admin/people/${personId}/files` : '/api/files'}?${new URLSearchParams({ folder, ...(cursor && { cursor }) })}`, { signal })

export const loadPeople = (signal: AbortSignal) => requestJson<PeopleResponse>('/api/admin/people', { signal })

export const signOut = () => requestJson('/auth/logout', { method: 'POST' })
