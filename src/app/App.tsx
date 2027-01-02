import { useSyncExternalStore } from 'react'
import { config } from './config'
import { FolderPicker } from './FolderPicker'
import { useFolders } from './folders'
import { useKeepOpen } from './hooks'
import { leave } from './leave'
import { fingerprint, readPhotoDetails } from './photo'
import { Picker } from './Picker'
import { makePoster } from './poster'
import { Progress } from './Progress'
import { Sent } from './Sent'
import { transport } from './transport'
import { browserHost, Uploader } from './uploader'

const uploader = new Uploader({
  transport,
  host: browserHost,
  maxFileBytes: config.maxFileBytes,
  makePoster,
  check: async (file) => ({ ...(await readPhotoDetails(file)), fingerprint: await fingerprint(file) }),
})

export function App() {
  const snapshot = useSyncExternalStore(uploader.subscribe, uploader.getSnapshot)
  const { current, folders, open, create, setStored } = useFolders()
  const isBusy = snapshot.phase === 'checking' || snapshot.phase === 'sending'
  const isSignedOut = snapshot.phase === 'signed-out'
  // Changes, and so refreshes the list, after every ten files and at the end.
  const listVersion = isBusy ? Math.floor(snapshot.sentFiles / 10) : snapshot.sentFiles
  useKeepOpen(isBusy)

  return (
    <>
      <header className="top">
        <span className="wordmark">Upload</span>
        <nav>
          {config.isAdmin && <a href="/admin">All files</a>}
          <button type="button" onClick={() => void leave()}>
            Sign out
          </button>
        </nav>
      </header>
      <main>
        <div className="owner">
          <span className="avatar" aria-hidden="true">
            {[...config.ownerName][0]?.toUpperCase()}
          </span>
          <h1>Send to {config.ownerName}</h1>
        </div>
        <Picker disabled={isSignedOut} onChoose={(files) => uploader.add(files, current)}>
          <FolderPicker current={current} folders={folders} disabled={isSignedOut} onOpen={open} onCreate={create} />
        </Picker>
        <Progress
          snapshot={snapshot}
          onRetry={() => uploader.retryFailed()}
          onSendAnyway={() => uploader.sendAnyway()}
        />
        <Sent
          key={current}
          folder={current}
          folders={folders}
          version={listVersion}
          onOpenFolder={open}
          onFoldersLoaded={setStored}
          onSignedOut={() => uploader.endSession()}
        />
      </main>
    </>
  )
}
