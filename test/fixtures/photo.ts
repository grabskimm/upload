/**
 * A 1 by 1 pixel JPEG with the details a phone adds: taken on 1 May 2024 at 10:20:30, UTC+3,
 * at 31.7767 N, 35.2345 E, on a made-up camera. Built here so that no real photo is needed.
 */

const ascii = (text: string) => [...text].map((character) => character.charCodeAt(0))
const u16 = (value: number) => [value >> 8, value & 255]
const u32 = (value: number) => [...u16(value >>> 16), ...u16(value & 65535)]

type Tag = [id: number, type: number, count: number, data: number[]]
const text = (id: number, value: string): Tag => [id, 2, value.length + 1, [...ascii(value), 0]]
const long = (id: number, value: number): Tag => [id, 4, 1, u32(value)]
const rationals = (id: number, values: [number, number][]): Tag => [id, 5, values.length, values.flat().flatMap(u32)]

/** One EXIF directory. Values over 4 bytes go after the directory, as the format requires. */
function directory(offset: number, tags: Tag[]): number[] {
  const entries: number[] = []
  const extra: number[] = []
  const extraStart = offset + 2 + tags.length * 12 + 4
  for (const [id, type, count, data] of tags) {
    entries.push(...u16(id), ...u16(type), ...u32(count))
    if (data.length <= 4) {
      entries.push(...data, ...Array<number>(4 - data.length).fill(0))
    } else {
      entries.push(...u32(extraStart + extra.length))
      extra.push(...data, ...(data.length % 2 ? [0] : []))
    }
  }
  return [...u16(tags.length), ...entries, ...u32(0), ...extra]
}

function exifSegment(): number[] {
  const main = (exif: number, gps: number) =>
    directory(8, [text(0x010f, 'Example'), text(0x0110, 'Phone 1'), long(0x8769, exif), long(0x8825, gps)])
  const exifStart = 8 + main(0, 0).length
  const exif = directory(exifStart, [text(0x9003, '2024:05:01 10:20:30'), text(0x9011, '+03:00')])
  const gpsStart = exifStart + exif.length
  const gps = directory(gpsStart, [
    text(1, 'N'),
    rationals(2, [[31, 1], [46, 1], [3612, 100]]),
    text(3, 'E'),
    rationals(4, [[35, 1], [14, 1], [420, 100]]),
  ])
  const tiff = [...ascii('MM'), 0, 42, ...u32(8), ...main(exifStart, gpsStart), ...exif, ...gps]
  const body = [...ascii('Exif'), 0, 0, ...tiff]
  return [0xff, 0xe1, ...u16(body.length + 2), ...body]
}

const PIXEL =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/APn+v//Z'

const pixel = Uint8Array.from(atob(PIXEL), (character) => character.charCodeAt(0))

export const photoWithLocation = new Uint8Array([...pixel.slice(0, 2), ...exifSegment(), ...pixel.slice(2)])

/** The same details in a HEIC photo, the format iPhones use. A plain blue square, made with libheif. */
const HEIC =
  'AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAZdtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAADRpbG9jAAAAAERAAAIAAQAAAAABuwABAAAAAAAAABoAAgAAAAAB1QABAAAAAAAAAPgAAAA4aWluZgAAAAAAAgAAABVpbmZlAgAAAAABAABodmMxAAAAABVpbmZlAgAAAQACAABFeGlmAAAAAA5waXRtAAAAAAABAAAA1mlwcnAAAAC3aXBjbwAAAHhodmNDAQNwAAAAkAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQArQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbqSSmubgIaDAgAAAMAyAAAAwAIQGIAAQAHRAHBcrAiQAAAABNjb2xybmNseAABAA0ABoAAAAAUaXNwZQAAAAAAAABAAAAAQAAAABBwaXhpAAAAAAMICAgAAAAXaXBtYQAAAAAAAAABAAEEgQIDBAAAABppcmVmAAAAAAAAAA5jZHNjAAIAAQABAAABGm1kYXQAAAAWKAGvGYD3fIU3tPMmRHopO/yYFeLRwAAAAAZFeGlmAABNTQAqAAAACAAEAQ8AAgAAAAgAAAA+ARAAAgAAAAgAAABGh2kABAAAAAEAAABOiCUABAAAAAEAAACIAAAAAEV4YW1wbGUAUGhvbmUgMQAAApADAAIAAAAUAAAAbJARAAIAAAAHAAAAgAAAAAAyMDI0OjA1OjAxIDEwOjIwOjMwACswMzowMAAAAAQAAQACAAAAAk4AAAAAAgAFAAAAAwAAAL4AAwACAAAAAkUAAAAABAAFAAAAAwAAANYAAAAAAAAAHwAAAAEAAAAuAAAAAQAAA4cAAAAZAAAAIwAAAAEAAAAOAAAAAQAAABUAAAAF'

export const heicWithLocation = Uint8Array.from(atob(HEIC), (character) => character.charCodeAt(0))
