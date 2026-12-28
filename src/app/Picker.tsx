import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react'
import { config } from './config'
import { fileSize } from './format'

interface Props {
  disabled: boolean
  onChoose: (files: File[]) => void
  /** Shown above the buttons. */
  children: ReactNode
}

/** Folders look like files when they are dropped, but can't be read. */
function droppedFiles(data: DataTransfer): File[] {
  return [...data.items]
    .filter((item) => item.kind === 'file' && !item.webkitGetAsEntry()?.isDirectory)
    .map((item) => item.getAsFile())
    .filter((file) => file !== null)
}

export function Picker({ disabled, onChoose, children }: Props) {
  const photoInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [isOver, setIsOver] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const limit = config.maxFilesPerBatch

  const choose = (files: File[]) => {
    if (files.length > limit) {
      setProblem(`You chose ${files.length} files. Please choose up to ${limit} at a time.`)
      return
    }
    setProblem(null)
    onChoose(files)
  }

  const onChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])]
    // Lets the same files be chosen again.
    event.target.value = ''
    choose(files)
  }

  // Files can be dropped anywhere on the page. Without this, the browser would open them and leave the page.
  useEffect(() => {
    const onDragOver = (event: DragEvent) => {
      event.preventDefault()
      setIsOver(!disabled)
    }
    const onDragLeave = (event: DragEvent) => {
      if (!event.relatedTarget) setIsOver(false)
    }
    const onDrop = (event: DragEvent) => {
      event.preventDefault()
      setIsOver(false)
      if (disabled || !event.dataTransfer) return
      const files = droppedFiles(event.dataTransfer)
      if (files.length > 0) choose(files)
      else setProblem('Folders can’t be sent. Open the folder and choose the files in it.')
    }
    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDrop)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDrop)
    }
  })

  return (
    <section className={isOver ? 'picker is-over' : 'picker'} aria-label="Choose files">
      {children}
      <div className="picker-buttons">
        <button type="button" className="button" disabled={disabled} onClick={() => photoInput.current?.click()}>
          Photos and videos
        </button>
        <button
          type="button"
          className="button button-light"
          disabled={disabled}
          onClick={() => fileInput.current?.click()}
        >
          Files
        </button>
      </div>
      {/* Naming image/heic here would make Safari convert other photos. */}
      <input ref={photoInput} type="file" accept="image/*,video/*" multiple hidden onChange={onChange} data-testid="photos" />
      <input ref={fileInput} type="file" multiple hidden onChange={onChange} data-testid="files" />
      <p className="hint">
        Up to {limit} at a time, {fileSize(config.maxFileBytes)} each
        <span className="drop-hint">. You can also drop them on this page.</span>
      </p>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </section>
  )
}
