import { useEffect, useRef, useState } from 'react'
import type { SentFile } from '../shared/api'
import { clock, extension, fileSize, kindOf, mayHavePreview, previewAddress, sentTime, takenTime } from './format'

/** Formats every current browser can show without a preview. */
const SHOWN_AS_IS = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif']

function Content({ file }: { file: SentFile }) {
  const view = `/api/files/${file.id}/view`
  const [sources, setSources] = useState(() => [
    ...(mayHavePreview(file) ? [previewAddress(file)] : []),
    ...(SHOWN_AS_IS.includes(file.type) ? [view] : []),
  ])

  const [canPlay, setCanPlay] = useState(true)
  const kind = kindOf(file)
  if (kind === 'photo' && sources[0]) {
    return <img src={sources[0]} alt={file.name} onError={() => setSources((left) => left.slice(1))} />
  }
  if (kind === 'video' && canPlay) {
    return (
      <video
        src={view}
        poster={mayHavePreview(file) ? previewAddress(file) : undefined}
        controls
        playsInline
        preload="metadata"
        onError={() => setCanPlay(false)}
      />
    )
  }
  if (kind === 'audio' && canPlay) {
    return <audio src={view} controls preload="metadata" onError={() => setCanPlay(false)} />
  }
  return (
    <p className="viewer-fallback">
      <span>{extension(file.name)}</span>
      {!canPlay && 'This browser can’t play it. Download it to watch or listen.'}
    </p>
  )
}

function Details({ file }: { file: SentFile }) {
  const { takenAt, latitude, longitude, camera, duration } = file
  return (
    <dl className="details">
      {takenAt && (
        <div>
          <dt>Taken</dt>
          <dd>{takenTime(takenAt)}</dd>
        </div>
      )}
      {latitude !== null && longitude !== null && (
        <div>
          <dt>Location</dt>
          <dd>
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${latitude.toFixed(6)},${longitude.toFixed(6)}`}
              target="_blank"
              rel="noreferrer"
            >
              {latitude.toFixed(4)}, {longitude.toFixed(4)}
            </a>
          </dd>
        </div>
      )}
      {camera && (
        <div>
          <dt>Camera</dt>
          <dd>{camera}</dd>
        </div>
      )}
      {duration !== null && (
        <div>
          <dt>Length</dt>
          <dd>{clock(duration)}</dd>
        </div>
      )}
      <div>
        <dt>Sent</dt>
        <dd>{sentTime(file.sentAt)}</dd>
      </div>
      <div>
        <dt>Size</dt>
        <dd>{fileSize(file.size)}</dd>
      </div>
    </dl>
  )
}

export function Viewer({ file, onClose }: { file: SentFile; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => dialog.current?.showModal(), [])

  return (
    <dialog
      ref={dialog}
      className="viewer"
      aria-label={file.name}
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && dialog.current?.close()}
    >
      <div className="viewer-body">
        <div className="viewer-content">
          <Content file={file} />
        </div>
        <h2>{file.name}</h2>
        <Details file={file} />
        <div className="viewer-buttons">
          <a className="button" href={`/api/files/${file.id}/download`} download={file.name}>
            Download
          </a>
          {kindOf(file) === 'pdf' && (
            <a className="button button-light" href={`/api/files/${file.id}/view`} target="_blank" rel="noreferrer">
              Open
            </a>
          )}
          <button type="button" className="button button-light" onClick={() => dialog.current?.close()}>
            Close
          </button>
        </div>
      </div>
    </dialog>
  )
}
