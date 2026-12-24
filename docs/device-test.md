# Phone checks

The automatic tests use real browsers but not real phones. Go through this list on an iPhone and an Android phone after the first deployment, and after changes to sending.

1. **Sign in.** Open <https://upload.mendelg.tech> and continue with Google.
2. **One photo with a location.** Take a photo with location turned on for the camera, and send it with **Photos and videos**. The page should say "1 photo with date and location". Open it and compare the date and the place on the map.
3. **The same photo in R2.** Download it from the bucket and check that it is the original: a `.HEIC` from an iPhone, with its size unchanged.
4. **Many files.** Send 500 photos at once. Then choose more than 500, which should be refused.
5. **A long video.** Send one of about 1 GB. Halfway, turn on flight mode for a minute. Sending should go on by itself.
6. **A closed page.** During another long video, close the browser. Open the page again and choose the same video. It should go on from about where it stopped.
7. **A locked phone.** Lock the screen during an upload. Phones pause web pages in the background, so it should go on after unlocking.

## Photos without a location

The site stores the exact file that the phone hands over, but a phone can remove the location before that.

- **iPhone:** tap **Options** in the photo picker, turn on **Location**, and set the format to **Current**. With **Automatic**, photos and videos may be converted first.
- **Android:** some pickers have a choice to include the location. Without one, put the photos in a zip file and send it with **Files**, or send them from a computer after copying them by cable.
- **Photos from a chat app** usually lost their location when they were sent there.
