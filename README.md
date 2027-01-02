# Upload

A small website where people sign in with Google and send photos, videos and files to one person.

- Any Google account can sign in. Each person sees only their own files.
- Admins see everyone's folders and files at `/admin`. You [choose who they are](docs/runbook.md#everyday-use).
- People can make folders and choose which one they send to.
- The owner finds the files in an R2 bucket, in one folder per email address, with the sender's folders inside it.
- Up to 500 files at a time and 2 GB per file. Uploads retry by themselves, and continue after a lost connection or a closed page.
- Files are stored exactly as they arrive, so the date, location and camera inside a photo stay in it.

It runs entirely on Cloudflare: one Worker for the pages and the API, R2 for the files, D1 for the list of files, and Images for previews.

## Make it your own

Everything that belongs to one installation is in [`wrangler.toml`](wrangler.toml).

1. Fork this repository.
2. In your Cloudflare account, create a bucket and a database:
   ```sh
   npx wrangler r2 bucket create my-upload
   npx wrangler d1 create my-upload
   ```
3. Edit `wrangler.toml`:

   | Setting | What it is |
   | --- | --- |
   | `name` | The name of your Worker |
   | `OWNER_NAME` | Who receives the files. Shown on both pages |
   | `pattern` | Your domain. It must be in the same Cloudflare account |
   | `bucket_name` | The bucket from step 2 |
   | `database_id` | The id that step 2 printed |
   | `MAX_FILES_PER_BATCH` | Files at a time. 500 is the tested maximum |
   | `MAX_FILE_BYTES` | Largest file, in bytes |
   | `USER_QUOTA_BYTES` | Space for one person, in bytes |
   | `MAX_FILES_PER_USER` | Files one person can have |

   Leave the `binding` names as they are. Any Google account can sign in, unless you [limit who can](docs/runbook.md#everyday-use).
4. Follow [the runbook](docs/runbook.md) to set up Google and connect the repository to Cloudflare.

The colours are at the top of [`src/styles/base.css`](src/styles/base.css).

## Run it on your computer

You need Node.js 22.18 or later. The files and the database stay on your computer.

```sh
npm install
cp .dev.vars.example .dev.vars   # then fill in the Google client
npm run dev                      # http://localhost:8787
```

To sign in, add `http://localhost:8787/auth/callback` to the redirect addresses of your Google client. Use Chrome or Firefox, because Safari refuses the sign-in cookie on `localhost`.

## Check it

```sh
npm run check      # lint, types and tests
npm run build
npm run test:e2e   # real browsers, after: npx playwright install chromium webkit
```

GitHub runs the same checks on every pull request. No test needs a Google or Cloudflare account.

## Where things are

| Folder | What is in it |
| --- | --- |
| `src/worker` | Sign-in, uploads, the list and downloads |
| `src/app` | The upload page. `uploader.ts` does the sending |
| `landing.html`, `src/styles` | The landing page and the look of both pages |
| `migrations` | The database tables |
| `docs` | [Runbook](docs/runbook.md) and [phone checks](docs/device-test.md) |
