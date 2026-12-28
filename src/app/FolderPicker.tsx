import { useState, type FormEvent } from 'react'
import type { Folder } from '../shared/api'
import { MAX_FOLDER_CHARACTERS } from '../shared/names'

interface Props {
  current: string
  folders: Folder[]
  disabled: boolean
  onOpen: (folder: string) => void
  /** Returns false if the name can't be used. */
  onCreate: (name: string) => boolean
}

/** Chooses the folder that files are sent to. */
export function FolderPicker({ current, folders, disabled, onOpen, onCreate }: Props) {
  const [isNaming, setIsNaming] = useState(false)
  const [name, setName] = useState('')
  const [hasProblem, setHasProblem] = useState(false)

  const close = () => {
    setIsNaming(false)
    setName('')
    setHasProblem(false)
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (onCreate(name)) close()
    else setHasProblem(true)
  }

  if (isNaming) {
    return (
      <form className="folder-form" onSubmit={submit} onKeyDown={(event) => event.key === 'Escape' && close()}>
        <input
          className="field"
          aria-label="Folder name"
          placeholder="Folder name"
          autoFocus
          autoComplete="off"
          enterKeyHint="done"
          maxLength={MAX_FOLDER_CHARACTERS}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <button type="submit" className="button button-small" disabled={disabled}>
          Create
        </button>
        <button type="button" className="button button-light button-small" onClick={close}>
          Cancel
        </button>
        {hasProblem && (
          <p className="problem" role="alert">
            Please type a name for the folder.
          </p>
        )}
      </form>
    )
  }

  return (
    <div className="folder-choice">
      {folders.length > 0 && (
        <select
          className="field"
          aria-label="Send to folder"
          disabled={disabled}
          value={current}
          onChange={(event) => onOpen(event.target.value)}
        >
          <option value="">No folder</option>
          {folders.map((folder) => (
            <option key={folder.name} value={folder.name}>
              {folder.name}
            </option>
          ))}
        </select>
      )}
      <button
        type="button"
        className="button button-light button-small"
        disabled={disabled}
        onClick={() => setIsNaming(true)}
      >
        New folder
      </button>
    </div>
  )
}
