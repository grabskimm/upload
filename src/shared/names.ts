export const MAX_FOLDER_CHARACTERS = 60

/** Path separators, control characters, invisible text-direction characters, and characters Windows refuses. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff\ufffd/\\:*?"<>|]+/g

const trimEnds = (name: string) => name.replace(/^[. ]+|[. ]+$/g, '')

export const limitCharacters = (text: string, max: number) => [...text].slice(0, max).join('')

/** Makes a name that is safe as one part of a path. The result can be empty. */
export const safeName = (name: string) =>
  trimEnds(name.toWellFormed().normalize('NFC').replace(UNSAFE, '_').replace(/\s+/g, ' '))

/** The browser and the Worker both use this, so a folder has the same name on the page and in the bucket. */
export const safeFolderName = (name: string) => trimEnds(limitCharacters(safeName(name), MAX_FOLDER_CHARACTERS))
