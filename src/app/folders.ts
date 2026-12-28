import { useState } from 'react'
import type { Folder } from '../shared/api'
import { safeFolderName } from '../shared/names'
import { config } from './config'

/** The open folder is remembered, so an interrupted upload goes on in the same place after signing in again. */
const STORAGE_KEY = `folder:${config.email}`

function remembered(): string {
  try {
    return safeFolderName(localStorage.getItem(STORAGE_KEY) ?? '')
  } catch {
    return ''
  }
}

function remember(folder: string): void {
  try {
    if (folder) localStorage.setItem(STORAGE_KEY, folder)
    else localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Storage is blocked. The folder is only forgotten when the page closes.
  }
}

export const forgetFolder = () => remember('')

/** Folders with files come from the server. New ones exist only on this page until a file is sent to them. */
export function useFolders() {
  const [current, setCurrent] = useState(remembered)
  const [created, setCreated] = useState(() => (current ? [current] : []))
  const [stored, setStored] = useState<Folder[]>([])

  const folders = [
    ...stored,
    ...created.filter((name) => !stored.some((folder) => folder.name === name)).map((name) => ({ name, count: 0 })),
  ].sort((a, b) => a.name.localeCompare(b.name))

  const open = (folder: string) => {
    setCurrent(folder)
    remember(folder)
  }

  /** Opens the folder if there is one with this name. Returns false if the name can't be used. */
  const create = (typed: string): boolean => {
    const name = safeFolderName(typed)
    if (!name) return false
    const existing = folders.find((folder) => folder.name.toLowerCase() === name.toLowerCase())
    if (!existing) setCreated((names) => [...names, name])
    open(existing?.name ?? name)
    return true
  }

  return { current, folders, open, create, setStored }
}
