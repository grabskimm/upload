/** Every test signs in as its own person, so that tests can run at the same time. */
export const PEOPLE = ['photos', 'video', 'files', 'folders', 'again', 'resume', 'limit', 'signed-out', 'sender', 'admin'] as const
export const DEVICES = ['android', 'iphone'] as const

export type Person = (typeof PEOPLE)[number]

export const emailOf = (device: string, person: Person) => `${person}@${device}.example`
export const sessionOf = (device: string, person: Person) => `session-of-${person}-on-${device}`
