import { useEffect, useEffectEvent, useState } from 'react'
import type { Folder, Person } from '../shared/api'
import { count } from './format'
import { leave } from './leave'
import { FolderList, Sent } from './Sent'
import { loadPeople, RequestError } from './transport'

const byName = (folders: Folder[]) => [...folders].sort((a, b) => a.name.localeCompare(b.name))
const fileCount = ({ folders }: Person) => folders.reduce((sum, folder) => sum + folder.count, 0)

const goToStart = () => window.location.assign('/')

/** One person's files, in the folder that was opened. */
function PersonFiles({ person, folder, onOpenFolder }: PersonFilesProps) {
  const [folders, setFolders] = useState(() => person.folders.filter(({ name }) => name))
  return (
    <Sent
      key={folder}
      person={person}
      folder={folder}
      folders={byName(folders)}
      version={0}
      onOpenFolder={onOpenFolder}
      onFoldersLoaded={setFolders}
      onSignedOut={goToStart}
    />
  )
}

interface PersonFilesProps {
  person: Person
  folder: string
  onOpenFolder: (folder: string) => void
}

/** Everyone's folders. The server only sends them to people on the ADMIN_EMAILS list. */
export function Admin() {
  const [people, setPeople] = useState<Person[] | null>(null)
  const [hasProblem, setHasProblem] = useState(false)
  const [loads, setLoads] = useState(0)
  const [open, setOpen] = useState<{ person: Person; folder: string } | null>(null)

  const showProblem = useEffectEvent((error: unknown) => {
    if (error instanceof RequestError && error.code === 'signed-out') goToStart()
    else setHasProblem(true)
  })

  useEffect(() => {
    document.title = 'All files'
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    loadPeople(controller.signal).then(
      (response) => {
        setHasProblem(false)
        setPeople(response.people)
      },
      (error: unknown) => {
        if (!controller.signal.aborted) showProblem(error)
      },
    )
    return () => controller.abort()
  }, [loads])

  const showEveryone = () => {
    setOpen(null)
    setLoads((current) => current + 1)
  }

  return (
    <>
      <header className="top">
        <span className="wordmark">Upload</span>
        <nav>
          <a href="/app">Send files</a>
          <button type="button" onClick={() => void leave()}>
            Sign out
          </button>
        </nav>
      </header>
      <main>
        <div className="owner">
          <h1>All files</h1>
        </div>
        {open ? (
          <>
            <button type="button" className="crumb back" onClick={showEveryone}>
              ← Everyone
            </button>
            <PersonFiles
              key={open.person.id}
              person={open.person}
              folder={open.folder}
              onOpenFolder={(folder) => setOpen({ ...open, folder })}
            />
          </>
        ) : (
          <>
            {hasProblem && (
              <p className="problem" role="alert">
                The folders couldn’t be loaded.{' '}
                <button type="button" className="link" onClick={() => setLoads((current) => current + 1)}>
                  Try again
                </button>
              </p>
            )}
            {people?.length === 0 && <p className="quiet">Nobody has sent any files yet.</p>}
            {people?.map((person) => (
              <section key={person.id} className="sent" aria-label={person.email}>
                <div className="sent-title">
                  <h2>{person.email}</h2>
                  <span className="quiet">{count(fileCount(person), 'file')}</span>
                </div>
                <FolderList
                  folders={byName(person.folders)}
                  label={`Folders of ${person.email}`}
                  onOpen={(folder) => setOpen({ person, folder })}
                />
              </section>
            ))}
          </>
        )}
      </main>
    </>
  )
}
