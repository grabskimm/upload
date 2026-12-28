import { PART_SIZE, partCount, partLength, type ManifestEntry } from '../shared/api'
import { RequestError, type Poster, type Transport } from './transport'

const FILES_AT_ONCE = 3
const REQUESTS_AT_ONCE = 4
const CHECKS_AT_ONCE = 4
const MAX_RETRIES = 5
const MAX_RESTARTS = 2

export type ItemStatus = 'waiting' | 'sending' | 'sent' | 'already-sent' | 'failed'

export interface Item {
  readonly key: number
  readonly file: File
  readonly status: ItemStatus
  readonly sentBytes: number
  /** Why the file failed, in words for the sender. */
  readonly problem: string | null
  readonly canRetry: boolean
}

export type Phase = 'idle' | 'checking' | 'sending' | 'done' | 'signed-out'

export interface Snapshot {
  phase: Phase
  items: readonly Item[]
  checkedFiles: number
  sentFiles: number
  sentBytes: number
  totalBytes: number
  /** Photos that came from a camera, and how many of them say where they were taken. */
  cameraPhotos: number
  locatedPhotos: number
}

type Check = (file: File) => Promise<Omit<ManifestEntry, 'name' | 'size' | 'type' | 'lastModified' | 'folder' | 'force'>>

/** The browser features the uploader depends on. Tests replace them. */
export interface Host {
  isOnline(): boolean
  isVisible(): boolean
  whenOnline(signal: AbortSignal): Promise<void>
  sleep(ms: number, signal: AbortSignal): Promise<void>
}

export interface UploaderOptions {
  transport: Transport
  check: Check
  /** Takes a still picture from a video. Resolves to null for other files. */
  makePoster: (file: File) => Promise<Poster | null>
  host: Host
  maxFileBytes: number
}

interface Job {
  item: Item
  id: string | null
  storedParts: number[]
  /** Chosen when the file was added. Opening another folder later doesn't move it. */
  folder: string
  force: boolean
  hasCamera: boolean
  hasLocation: boolean
  checked: boolean
}

class Slots {
  private waiting: (() => void)[] = []
  constructor(private free: number) {}

  async use<T>(work: () => Promise<T>): Promise<T> {
    if (this.free > 0) this.free--
    else await new Promise<void>((resolve) => this.waiting.push(resolve))
    try {
      return await work()
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.free++
    }
  }
}

/** Runs the work for every entry, a few at a time. Stops at the first error. */
async function forEach<T>(entries: Iterable<T>, atOnce: number, work: (entry: T) => Promise<void>): Promise<void> {
  const queue = [...entries]
  let stopped = false
  const run = async () => {
    for (let entry = queue.shift(); entry !== undefined && !stopped; entry = queue.shift()) {
      try {
        await work(entry)
      } catch (error) {
        stopped = true
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: atOnce }, run))
}

const messageFor = (error: unknown) =>
  error instanceof RequestError ? error.message : 'This file could not be read. Try choosing it again.'

export class Uploader {
  private jobs: Job[] = []
  private queue: Job[] = []
  private sending = 0
  private checking: Promise<void> = Promise.resolve()
  private checksLeft = 0
  private signedOut = false
  private nextKey = 1
  private requests = new Slots(REQUESTS_AT_ONCE)
  private stop = new AbortController()

  private listeners = new Set<() => void>()
  private snapshot: Snapshot = this.takeSnapshot()
  private notification: ReturnType<typeof setTimeout> | null = null

  constructor(private readonly options: UploaderOptions) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getSnapshot = () => this.snapshot

  /** Adds files. A new batch after a finished one starts a new count. */
  add(files: File[], folder: string): void {
    this.addAll(files.map((file) => ({ file, folder })))
  }

  private addAll(files: { file: File; folder: string }[], { force = false } = {}): void {
    if (this.signedOut || files.length === 0) return
    if (this.snapshot.phase === 'done') this.jobs = []

    const tooLarge = (file: File) => file.size > this.options.maxFileBytes
    const jobs = files.map(({ file, folder }): Job => ({
      item: {
        key: this.nextKey++,
        file,
        status: tooLarge(file) ? 'failed' : 'waiting',
        sentBytes: 0,
        problem: tooLarge(file) ? 'This file is too large.' : null,
        canRetry: !tooLarge(file),
      },
      id: null,
      storedParts: [],
      folder,
      force,
      hasCamera: false,
      hasLocation: false,
      checked: false,
    }))
    this.jobs.push(...jobs)
    this.checkSoon(jobs.filter((job) => job.item.status === 'waiting'))
    this.notifyNow()
  }

  retryFailed(): void {
    const failed = this.jobs.filter((job) => job.item.status === 'failed' && job.item.canRetry)
    for (const job of failed) this.update(job, { status: 'waiting', problem: null })
    this.queue.push(...failed.filter((job) => job.id))
    this.checkSoon(failed.filter((job) => !job.id))
    this.sendNext()
    this.notifyNow()
  }

  /** Sends files again that the server already had. */
  sendAnyway(): void {
    const files = this.jobs
      .filter((job) => job.item.status === 'already-sent')
      .map(({ item, folder }) => ({ file: item.file, folder }))
    this.jobs = this.jobs.filter((job) => job.item.status !== 'already-sent')
    this.notifyNow()
    this.addAll(files, { force: true })
  }

  private checkSoon(jobs: Job[]): void {
    if (jobs.length === 0) return
    this.checksLeft++
    this.checking = this.checking.then(async () => {
      await this.checkBatch(jobs)
      this.checksLeft--
      this.sendNext()
      this.notifyNow()
    })
  }

  private async checkBatch(jobs: Job[]): Promise<void> {
    const { check, transport } = this.options
    const signal = this.stop.signal
    const ready: { job: Job; entry: ManifestEntry }[] = []

    await forEach(jobs, CHECKS_AT_ONCE, async (job) => {
      const { file } = job.item
      try {
        const details = await check(file)
        job.hasCamera = details.camera !== null
        job.hasLocation = details.latitude !== null
        ready.push({
          job,
          entry: {
            ...details,
            name: file.name,
            size: file.size,
            type: file.type,
            lastModified: file.lastModified || null,
            folder: job.folder,
            force: job.force,
          },
        })
      } catch (error) {
        this.fail(job, error)
      }
      job.checked = true
      this.notify()
    })
    if (ready.length === 0) return

    try {
      const { files } = await this.attempt(signal, () => transport.createBatch(ready.map(({ entry }) => entry), signal))
      ready.forEach(({ job }, index) => {
        const answer = files[index]!
        job.id = answer.id
        job.storedParts = answer.storedParts
        if (answer.status === 'already-sent') this.update(job, { status: 'already-sent' })
        else this.queue.push(job)
      })
    } catch (error) {
      for (const { job } of ready) this.fail(job, error)
    }
  }

  private sendNext(): void {
    while (this.sending < FILES_AT_ONCE && this.queue.length > 0 && !this.signedOut) {
      const job = this.queue.shift()!
      this.sending++
      this.update(job, { status: 'sending', sentBytes: 0 })
      void this.send(job)
        .then(
          () => this.update(job, { status: 'sent', sentBytes: job.item.file.size }),
          (error: unknown) => this.fail(job, error),
        )
        .finally(() => {
          this.sending--
          this.sendNext()
        })
    }
  }

  private async send(job: Job): Promise<void> {
    const { file } = job.item
    await this.sendPoster(job)
    if (file.size <= PART_SIZE) {
      const signal = this.stop.signal
      const onProgress = (sentBytes: number) => this.update(job, { sentBytes })
      await this.attempt(signal, () =>
        this.options.transport.put(`/api/files/${job.id}/content`, file, { signal, onProgress }),
      )
      return
    }

    for (let restarts = 0; ; restarts++) {
      try {
        return await this.sendParts(job)
      } catch (error) {
        const mustRestart = error instanceof RequestError && ['restart', 'missing-parts'].includes(error.code)
        if (!mustRestart || restarts === MAX_RESTARTS) throw error
        job.storedParts = []
      }
    }
  }

  /** A video without a still picture is still worth sending, so problems are ignored here. */
  private async sendPoster(job: Job): Promise<void> {
    const { signal } = this.stop
    try {
      const poster = await this.options.makePoster(job.item.file)
      if (poster) await this.requests.use(() => this.options.transport.putPoster(job.id!, poster, signal))
    } catch {
      signal.throwIfAborted()
    }
  }

  private async sendParts(job: Job): Promise<void> {
    const { file } = job.item
    const { transport } = this.options

    // Stops the other parts when one fails for good, or when the session ends.
    const parts = new AbortController()
    const { signal } = parts
    const stopParts = () => parts.abort()
    if (this.stop.signal.aborted) stopParts()
    this.stop.signal.addEventListener('abort', stopParts)

    const sent = new Map(job.storedParts.map((part) => [part, partLength(file.size, part)]))
    const report = (part: number, bytes: number) => {
      sent.set(part, bytes)
      let sentBytes = 0
      for (const value of sent.values()) sentBytes += value
      this.update(job, { sentBytes })
    }

    const missing = Array.from({ length: partCount(file.size) }, (_, index) => index + 1).filter(
      (part) => !sent.has(part),
    )
    try {
      await forEach(missing, REQUESTS_AT_ONCE, async (part) => {
        const start = (part - 1) * PART_SIZE
        await this.attempt(signal, () => {
          const body = file.slice(start, start + partLength(file.size, part))
          return transport.put(`/api/files/${job.id}/parts/${part}`, body, {
            signal,
            onProgress: (bytes) => report(part, bytes),
          })
        })
        report(part, partLength(file.size, part))
        job.storedParts.push(part)
      })
    } catch (error) {
      stopParts()
      throw error
    } finally {
      this.stop.signal.removeEventListener('abort', stopParts)
    }
    await this.attempt(this.stop.signal, () => transport.complete(job.id!, this.stop.signal))
  }

  /**
   * Repeats a request that failed for a temporary reason, waiting longer each time.
   * Failures while the device is offline or the page is in the background don't use up the retries,
   * because phones cut connections when the screen locks.
   */
  private async attempt<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    const { host } = this.options
    for (let failures = 0, waits = 0; ; waits++) {
      await host.whenOnline(signal)
      try {
        return await this.requests.use(() => {
          signal.throwIfAborted()
          return work()
        })
      } catch (error) {
        if (error instanceof RequestError && error.code === 'signed-out') this.endSession()
        if (signal.aborted || !(error instanceof RequestError) || !error.isTemporary) throw error
        if (host.isOnline() && host.isVisible() && ++failures > MAX_RETRIES) throw error
      }
      await host.sleep(Math.min(30_000, 1000 * 2 ** waits) * (0.5 + Math.random() / 2), signal)
    }
  }

  /** Stops everything. Called when the server says that the person is no longer signed in. */
  endSession(): void {
    this.signedOut = true
    this.queue = []
    this.stop.abort()
    this.notifyNow()
  }

  private fail(job: Job, error: unknown): void {
    this.update(job, { status: 'failed', sentBytes: 0, problem: messageFor(error) })
  }

  private update(job: Job, changes: Partial<Item>): void {
    job.item = { ...job.item, ...changes }
    this.notify()
  }

  private takeSnapshot(): Snapshot {
    const snapshot: Snapshot = {
      phase: 'idle',
      items: this.jobs.map((job) => job.item),
      checkedFiles: 0,
      sentFiles: 0,
      sentBytes: 0,
      totalBytes: 0,
      cameraPhotos: 0,
      locatedPhotos: 0,
    }
    let isSending = false
    for (const job of this.jobs) {
      const { status, file, sentBytes } = job.item
      if (job.checked) snapshot.checkedFiles++
      if (status === 'already-sent') continue
      if (status === 'sent') snapshot.sentFiles++
      if (job.hasCamera) snapshot.cameraPhotos++
      if (job.hasCamera && job.hasLocation) snapshot.locatedPhotos++
      if (status !== 'failed') {
        snapshot.totalBytes += file.size
        snapshot.sentBytes += Math.min(sentBytes, file.size)
      }
      if (status === 'sending' || (status === 'waiting' && job.id)) isSending = true
    }
    if (this.signedOut) snapshot.phase = 'signed-out'
    else if (isSending) snapshot.phase = 'sending'
    else if (this.checksLeft > 0) snapshot.phase = 'checking'
    else if (this.jobs.length > 0) snapshot.phase = 'done'
    return snapshot
  }

  /** Progress arrives many times a second. The page is told at most ten times. */
  private notify(): void {
    this.notification ??= setTimeout(() => this.notifyNow(), 100)
  }

  private notifyNow(): void {
    if (this.notification !== null) clearTimeout(this.notification)
    this.notification = null
    this.snapshot = this.takeSnapshot()
    for (const listener of this.listeners) listener()
  }
}

/** Resolves when `start` calls back, or rejects when the signal is aborted. Cleans up after either. */
function untilAborted(signal: AbortSignal, start: (done: () => void) => () => void): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason as Error)
    const finish = (settle: () => void) => {
      signal.removeEventListener('abort', onAbort)
      cleanUp()
      settle()
    }
    const onAbort = () => finish(() => reject(signal.reason as Error))
    signal.addEventListener('abort', onAbort)
    const cleanUp = start(() => finish(resolve))
  })
}

export const browserHost: Host = {
  isOnline: () => navigator.onLine,
  isVisible: () => document.visibilityState === 'visible',
  whenOnline: async (signal) => {
    if (navigator.onLine) return
    await untilAborted(signal, (done) => {
      window.addEventListener('online', done)
      return () => window.removeEventListener('online', done)
    })
  },
  sleep: (ms, signal) =>
    untilAborted(signal, (done) => {
      const timer = setTimeout(done, ms)
      return () => clearTimeout(timer)
    }),
}
