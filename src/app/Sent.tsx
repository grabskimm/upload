import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { FilesResponse, SentFile } from '../shared/api'
import { config } from './config'
import { clock, count, extension, kindOf, mayHavePreview, previewAddress } from './format'
import { loadFiles, RequestError } from './transport'
import { Viewer } from './Viewer'

interface List {
  files: SentFile[]
  nextCursor: string | null
  total: number
}

function Tile({ file, onOpen }: { file: SentFile; onOpen: () => void }) {
  const [hasPreview, setHasPreview] = useState(mayHavePreview(file))
  return (
    <li>
      <button type="button" className="tile" onClick={onOpen} aria-label={file.name}>
        {hasPreview ? (
          <>
            <img src={previewAddress(file)} alt="" loading="lazy" onError={() => setHasPreview(false)} />
            {file.duration !== null && <span className="tile-duration">{clock(file.duration)}</span>}
          </>
        ) : (
          <>
            <span className="tile-type">
              {kindOf(file) === 'video' && <PlayIcon />}
              {extension(file.name)}
            </span>
            <span className="tile-name">{file.name}</span>
          </>
        )}
      </button>
    </li>
  )
}

const PlayIcon = () => (
  <svg width="11" height="12" viewBox="0 0 11 12" aria-hidden="true">
    <path d="M1.5 1.5v9l8-4.5z" fill="currentColor" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
  </svg>
)

/** Puts the newest page on top of the files that were already loaded. */
function withNewest(list: List | null, page: FilesResponse): List {
  const newest = { files: page.files, nextCursor: page.nextCursor, total: page.totals?.count ?? page.files.length }
  const isNew = new Set(page.files.map((file) => file.id))
  const older = list?.files.filter((file) => !isNew.has(file.id)) ?? []
  // Without a file in common, more than a page of new files arrived, and there is a gap between the two.
  if (!list || older.length === list.files.length) return newest
  return { ...list, files: [...page.files, ...older], total: newest.total }
}

/** Newest first. Looks for new files when `version` changes. */
export function Sent({ version, onSignedOut }: { version: number; onSignedOut: () => void }) {
  const [list, setList] = useState<List | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [retries, setRetries] = useState(0)
  const [isLoading, setIsLoading] = useState(false)
  const [open, setOpen] = useState<SentFile | null>(null)
  const end = useRef<HTMLDivElement>(null)

  const showProblem = useEffectEvent((error: unknown) => {
    if (error instanceof RequestError && error.code === 'signed-out') onSignedOut()
    else setProblem('Your files couldn’t be loaded.')
  })

  useEffect(() => {
    const controller = new AbortController()
    loadFiles(null, controller.signal).then(
      (page) => {
        setProblem(null)
        setList((current) => withNewest(current, page))
      },
      (error: unknown) => {
        if (!controller.signal.aborted) showProblem(error)
      },
    )
    return () => controller.abort()
  }, [version, retries])

  const cursor = list?.nextCursor ?? null
  const loadMore = useEffectEvent(async () => {
    if (!cursor || isLoading) return
    setIsLoading(true)
    try {
      const page = await loadFiles(cursor)
      setList((current) =>
        current?.nextCursor === cursor
          ? { ...current, files: [...current.files, ...page.files], nextCursor: page.nextCursor }
          : current,
      )
    } catch (error) {
      showProblem(error)
    } finally {
      setIsLoading(false)
    }
  })

  // A new observer reports at once, so loading goes on until the end of the list is out of view.
  useEffect(() => {
    if (!end.current || !cursor || isLoading || problem) return
    const observer = new IntersectionObserver(([entry]) => entry?.isIntersecting && void loadMore(), {
      rootMargin: '800px',
    })
    observer.observe(end.current)
    return () => observer.disconnect()
  }, [cursor, isLoading, problem])

  return (
    <section className="sent" aria-label="Sent files">
      <div className="sent-title">
        <h2>Sent</h2>
        {list && list.total > 0 && <span className="quiet">{count(list.total, 'file')}</span>}
      </div>
      {list?.files.length === 0 && <p className="quiet">Files you send from {config.email} will appear here.</p>}
      <ul className="grid">
        {list?.files.map((file) => <Tile key={file.id} file={file} onOpen={() => setOpen(file)} />)}
      </ul>
      {problem && (
        <p className="problem" role="alert">
          {problem}{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              setProblem(null)
              setRetries((current) => current + 1)
            }}
          >
            Try again
          </button>
        </p>
      )}
      <div ref={end} />
      {open && <Viewer key={open.id} file={open} onClose={() => setOpen(null)} />}
    </section>
  )
}
