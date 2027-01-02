# Runbook

There is one deployment. Every push to `main` goes live at <https://upload.mendelg.tech>.

## Before the first deployment

### 1. Change the build settings

In Cloudflare, open **Workers & Pages > upload > Settings > Build**.

| Setting | Default | Change to |
| --- | --- | --- |
| Build command | empty | `npm run check && npm run build` |
| Deploy command | `npx wrangler deploy` | `npm run deploy` |
| Branch control > Enable Preview Builds | on | off |

- The build command is needed because the pages are built first. It also runs the tests, because Cloudflare doesn't wait for the checks on GitHub.
- `npm run deploy` updates the database tables and then deploys.
- Previews would use the real bucket and database, so they are off.

### 2. Allow the build to update the database

The API token under **Settings > Build > API token** needs the permission **Account > D1 > Edit**. The token that Cloudflare makes by default doesn't have it.

### 3. Set up Google

In the [Google Cloud console](https://console.cloud.google.com/auth/clients), the OAuth client must have:

- Type: web application
- Authorised redirect address: `https://upload.mendelg.tech/auth/callback`

Under **Audience**, the publishing status must be **In production**. While it is **Testing**, only the listed test users can sign in. The app asks only for the name and email address, which Google doesn't review.

### 4. Store the Google values

Under **Settings > Variables and Secrets** of the Worker, there must be two entries of type **Secret**:

- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`

A deployment stops with an error if one is missing. Plain variables that are set in the dashboard are removed by a deployment, so change those in `wrangler.toml`.

### 5. Deploy and check

Merge to `main` and follow the build under **Deployments**. The first deployment also creates the DNS record for the domain. It fails if `upload.mendelg.tech` already has a record, so remove an old one first.

Then go through the [phone checks](device-test.md).

## Everyday use

**Find someone's files.** Open <https://upload.mendelg.tech/admin> as an [admin](#everyday-use), or open **R2 > upload**. The path is `email/date/id-name`, for example `jane@gmail.com/2026-12-24/1a2b3c4d-IMG_0001.HEIC`. If the sender chose a folder, it comes after the email: `jane@gmail.com/Wedding/2026-12-24/1a2b3c4d-IMG_0001.HEIC`. The date is the day it was sent, in UTC. The folder `_previews` holds small pictures for the upload page and can be ignored.

**Remove a file.** Delete it in R2, and then from the list, or the sender still sees it and can't send it again:

```sh
npx wrangler d1 execute UPLOAD_DB --remote --command "DELETE FROM files WHERE r2_key = 'jane@gmail.com/2026-12-24/1a2b3c4d-IMG_0001.HEIC'"
```

**Limit who can sign in.** Under **Settings > Variables and Secrets** of the Worker, add `ALLOWED_EMAILS` with type **Secret**: the addresses, separated by commas. Everyone else is signed out right away. Delete it to let any Google account in again. Don't put the addresses in `wrangler.toml`, because everyone who can see the repository can read them.

**Choose who can see everyone's files.** In the same place, add `ADMIN_EMAILS` with type **Secret**: the addresses, separated by commas. They get a link **All files** on the upload page, which leads to `/admin` with everyone's folders. They can open and download the files, not change them. They can always sign in, also when `ALLOWED_EMAILS` doesn't have them. Without this secret nobody is an admin. The landing page says that only the sender and the owner can see the files, so add only addresses of the owner.

**Watch the cost.** Storage is the main cost, see [R2 pricing](https://developers.cloudflare.com/r2/pricing/). Each new photo also uses one of the monthly free transformations of [Cloudflare Images](https://developers.cloudflare.com/images/pricing/). When those run out, new photos show as plain tiles, and sending still works. The Workers free plan allows 100,000 requests a day.

## When something goes wrong

Errors are under **Workers & Pages > upload > Observability**, or live with `npx wrangler tail upload`.

| What you see | What to do |
| --- | --- |
| The build stops at "migrations apply" with an authentication error | Give the API token D1 Edit, step 2 |
| The build stops because `./dist` doesn't exist | Set the build command, step 1 |
| The build stops because of missing secrets | Add both secrets, step 4 |
| Google shows `redirect_uri_mismatch` | Correct the redirect address, step 3 |
| Google says the app is being tested, or access is blocked | Set the status to In production, step 3 |
| "Google sign-in didn't work" on the landing page | Look at the logs. Usually the client secret is wrong |
| Photos arrive without a location | See the [phone checks](device-test.md#photos-without-a-location) |

**Go back to an earlier version.** Under **Deployments**, choose the earlier version and **Rollback**. Then revert the change on GitHub, or the next push brings it back. The database tables stay as they are, so a migration must always work with the version before it.

**Replace the Google secret.** Add a second secret to the client in Google, store it as `GOOGLE_CLIENT_SECRET`, sign in to check, and then delete the first one in Google. People who are signed in stay signed in.

**Sign everyone out.**

```sh
npx wrangler d1 execute UPLOAD_DB --remote --command "DELETE FROM sessions"
```
