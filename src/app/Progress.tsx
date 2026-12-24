import { count } from './format'
import { LocationHelp } from './LocationHelp'
import type { Item, Snapshot } from './uploader'

interface Props {
  snapshot: Snapshot
  onRetry: () => void
  onSendAnyway: () => void
}

function headline({ phase, items, checkedFiles, sentFiles }: Snapshot, toSend: number): string {
  if (phase === 'checking') return `Getting ready, ${checkedFiles} of ${items.length}`
  if (phase === 'sending') return `Sending ${Math.min(sentFiles + 1, toSend)} of ${toSend}`
  if (sentFiles > 0) return `${count(sentFiles, 'file')} sent`
  return 'Nothing was sent'
}

function FileNames({ items }: { items: readonly Item[] }) {
  return (
    <ul className="names">
      {items.map((item) => (
        <li key={item.key}>
          <span>{item.file.name}</span>
          {item.problem && <span className="quiet">{item.problem}</span>}
        </li>
      ))}
    </ul>
  )
}

export function Progress({ snapshot, onRetry, onSendAnyway }: Props) {
  const { phase, items, sentBytes, totalBytes, sentFiles } = snapshot
  if (phase === 'idle') return null

  if (phase === 'signed-out') {
    return (
      <section className="progress" aria-label="Upload progress">
        <p className="progress-title" role="alert">
          You’ve been signed out
        </p>
        <p className="quiet">
          <a href="/auth/login">Sign in again</a>, then choose the same files. Sending continues where it stopped.
        </p>
      </section>
    )
  }

  const failed = items.filter((item) => item.status === 'failed')
  const alreadySent = items.filter((item) => item.status === 'already-sent')
  const toSend = items.length - alreadySent.length
  const isBusy = phase !== 'done'
  const percent =
    phase === 'checking' ? 0 : totalBytes > 0 ? Math.floor((sentBytes / totalBytes) * 100) : sentFiles > 0 ? 100 : 0

  return (
    <section className="progress" aria-label="Upload progress">
      <div className="progress-line">
        <span className="progress-title" role="status">
          {headline(snapshot, toSend)}
        </span>
        {phase === 'sending' && <span className="quiet">{percent}%</span>}
      </div>
      {isBusy && (
        <>
          <progress className="bar" max={100} value={percent} aria-label="Sent so far" />
          <p className="quiet">Keep this page open until it finishes.</p>
        </>
      )}

      {failed.length > 0 && (
        <details className="notice">
          <summary>{failed.length === 1 ? '1 file wasn’t sent' : `${failed.length} files weren’t sent`}</summary>
          <FileNames items={failed} />
        </details>
      )}
      {!isBusy && failed.some((item) => item.canRetry) && (
        <button type="button" className="button button-small" onClick={onRetry}>
          Try again
        </button>
      )}

      {alreadySent.length > 0 && (
        <details className="notice">
          <summary>
            {alreadySent.length === 1
              ? '1 file was already sent, so it was skipped'
              : `${alreadySent.length} files were already sent, so they were skipped`}
          </summary>
          <FileNames items={alreadySent} />
          {!isBusy && (
            <button type="button" className="button button-light button-small" onClick={onSendAnyway}>
              Send again anyway
            </button>
          )}
        </details>
      )}

      {!isBusy && <LocationHelp photos={snapshot.cameraPhotos} located={snapshot.locatedPhotos} />}
    </section>
  )
}
