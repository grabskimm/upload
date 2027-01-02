import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { FilesResponse, Folder, Person, SentFile } from '../shared/api'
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

const FolderIcon = () => (
  <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden="true">
    <path
      d="M1 3.5A2.5 2.5 0 0 1 3.5 1h4l2.5 2.5h8.5A2.5 2.5 0 0 1 21 6v8.5a2.5 2.5 0 0 1-2.5 2.5h-15A2.5 2.5 0 0 1 1 14.5z"
      fill="currentColor"
    />
  </svg>
)

interface FolderListProps {
  folders: Folder[]
  label?: string
  onOpen: (folder: string) => void
}

export function FolderList({ folders, label = 'Folders', onOpen }: FolderListProps) {
  return (
    <ul className="folders" aria-label={label}>
      {folders.map(({ name, count: files }) => (
        <li key={name}>
          <button type="button" className="folder" onClick={() => onOpen(name)}>
            <FolderIcon />
            <span className="folder-name">{name || 'No folder'}</span>
            <span className="quiet">{files > 0 ? count(files, 'file') : 'Empty'}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Puts the newest page on top of the files that were already loaded. */
function withNewest(list: List | null, page: FilesResponse): List {
  const newest = { files: page.files, nextCursor: page.nextCursor, total: page.totals?.count ?? page.files.length }
  const isNew = new Set(page.files.map((file) => file.id))
  const older = list?.files.filter((file) => !isNew.has(file.id)) ?? []
  // Without a file in common, more than a page of new files arrived, and there is a gap between the two.
  if (!list || older.length === list.files.length) return newest
  return { ...list, files: [...page.files, ...older], total: newest.total }
}

interface Props {
  /** Whose files an admin is looking at. Left out for the person's own files. */
  person?: Person
  /** The open folder, or empty for the files without one. Needs a new `key` when it changes. */
  folder: string
  folders: Folder[]
  version: number
  onOpenFolder: (folder: string) => void
  onFoldersLoaded: (folders: Folder[]) => void
  onSignedOut: () => void
}

/** Newest first. Looks for new files when `version` changes. */
export function Sent({ person, folder, folders, version, onOpenFolder, onFoldersLoaded, onSignedOut }: Props) {
  const personId = person?.id ?? null
  const title = person?.email ?? 'Sent'
  const [list, setList] = useState<List | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [retries, setRetries] = useState(0)
  const [isLoading, setIsLoading] = useState(false)
  const [open, setOpen] = useState<SentFile | null>(null)
  const end = useRef<HTMLDivElement>(null)

  const showProblem = useEffectEvent((error: unknown) => {
    if (error instanceof RequestError && error.code === 'signed-out') onSignedOut()
    else setProblem(`${person ? 'The' : 'Your'} files couldn’t be loaded.`)
  })

  const showNewest = useEffectEvent((page: FilesResponse) => {
    setProblem(null)
    setList((current) => withNewest(current, page))
    if (page.folders) onFoldersLoaded(page.folders)
  })

  useEffect(() => {
    const controller = new AbortController()
    loadFiles(personId, folder, null, controller.signal).then(
      (page) => showNewest(page),
      (error: unknown) => {
        if (!controller.signal.aborted) showProblem(error)
      },
    )
    return () => controller.abort()
  }, [personId, folder, version, retries])

  const cursor = list?.nextCursor ?? null
  const loadMore = useEffectEvent(async () => {
    if (!cursor || isLoading) return
    setIsLoading(true)
    try {
      const page = await loadFiles(personId, folder, cursor)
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

  // Outside the folders, this also counts the files in them.
  const inFolders = folder ? 0 : folders.reduce((sum, { count: files }) => sum + files, 0)
  const total = (list?.total ?? 0) + inFolders

  return (
    <section className="sent" aria-label="Sent files">
      <div className="sent-title">
        <h2>
          {folder ? (
            <>
              <button type="button" className="crumb" onClick={() => onOpenFolder('')}>
                {title}
              </button>
              <span className="crumb-line" aria-hidden="true">
                /
              </span>
              {folder}
            </>
          ) : (
            title
          )}
        </h2>
        {list && total > 0 && <span className="quiet">{count(total, 'file')}</span>}
      </div>
      {!folder && folders.length > 0 && <FolderList folders={folders} onOpen={onOpenFolder} />}
      {list?.files.length === 0 && folder && !person && (
        <p className="quiet">Files you send now go into this folder. It is saved with the first file.</p>
      )}
      {list?.files.length === 0 && !folder && folders.length === 0 && !person && (
        <p className="quiet">Files you send from {config.email} will appear here.</p>
      )}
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
