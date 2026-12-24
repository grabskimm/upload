import { count } from './format'

type Device = 'iphone' | 'android' | 'computer'

function currentDevice(): Device {
  const { userAgent, maxTouchPoints } = navigator
  if (/android/i.test(userAgent)) return 'android'
  // iPads say they are Macs, but Macs have no touch screen.
  if (/iphone|ipad|ipod/i.test(userAgent) || (/macintosh/i.test(userAgent) && maxTouchPoints > 1)) return 'iphone'
  return 'computer'
}

const HELP: Record<Device, string> = {
  iphone:
    'When you choose photos, tap Options at the bottom of the picker, turn on Location, and set the format to Current.',
  android:
    'Android can remove the location before a website gets the photo. If the picker offers to include location, accept it. Otherwise put the photos in a zip file and send that with the Files button.',
  computer: 'The location was missing from these photos on your computer. Copying them from the phone by cable keeps it.',
}

/** Says what arrived. It can't know why a location is missing, because the camera may never have saved one. */
export function LocationHelp({ photos, located }: { photos: number; located: number }) {
  if (photos === 0) return null
  if (located === photos) return <p className="quiet">{count(photos, 'photo')} with date and location</p>

  const missing = photos - located
  return (
    <details className="notice">
      <summary>
        {located === 0
          ? `No location in ${photos === 1 ? 'this photo' : `these ${photos} photos`}`
          : `No location in ${count(missing, 'photo')} of ${photos}`}
      </summary>
      <p className="quiet">{HELP[currentDevice()]}</p>
    </details>
  )
}
