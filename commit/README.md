# commit.gocoder.io

GoCoder reads from and commits to GitHub through this page, so that no GitHub token is ever on a GoCoder
page, where programs that people and agents run could read it (they can run JavaScript there, with
`syscall/js`). GoCoder shows the page in a hidden frame and asks it, with `postMessage`, to read a
repository or to make a commit (`web/app/js/github.js`). The page keeps the person's sign-in in its own
storage, and does the calls to GitHub itself.

- `page.html`: the page. It signs a person in with GitHub, renews the sign-in by itself (a token lasts 8
  hours, and its refresh token about 6 months, renewed with each use), reads repositories, and makes one
  commit of many files with GitHub's Git Data API. It decides where a commit may go (`checkName` and
  `checkBranch`): `gocoderio/gocoder` only on the branch `test`; other repositories on `gocoder/...`, and on
  any other branch except the repository's default branch and those that GitHub marks as protected.
  At `/allow` the person says, once for each repository, that GoCoder may commit to it, and read it when
  it is private (`needAllowed`): a program on a GoCoder page can ask this page for all that GoCoder can.
  Who allowed a repository when the page asked only for `gocoder/...` is asked again at the first commit to
  another branch.
  At `/deploy` the person puts a branch live: see Deploy, below. At `/merge?repo=owner/name&from=test&to=main` they
  bring what one branch has more into another, with the same click, and nothing goes live: `to` moves up to `from`, or
  both are merged when it has commits of its own. It is never forced, and never into a branch `deploy/...`.
- `worker.js`: serves the page, and swaps a sign-in code or a refresh token for tokens, which needs the
  GitHub App's client secret. It also verifies deployment passkeys and writes deployment refs. It logs nothing.

One Worker and one GitHub App serve everyone. Each person signs in with their own GitHub account, and can
only commit where they have write access and the app is installed.

- `relay.js`: passes the messages between GoCoder in the browser of one app, such as Claude, and its reviewer page in
  that of another, such as ChatGPT (`web/app/js/reviewlink.js`). Both sides encrypt them with a key made from the
  reviewer code, which never comes here. The relay cannot read or change them. It sees their size and time, and
  the addresses of both sides, and keeps and logs nothing. Each code has a Durable Object of its own, with at most one
  connection for each side. When the free allowance of a day is used up, reviewers in another app cannot connect until the
  next day; the sign-in and the commits go on.

## GitHub Issues

For private Backlog reads and confirmed issue creation, grant the GitHub App repository Issues read and write permission. Existing installations must accept the change. The user must have access to the selected repository and allow private reads in GoCoder. The issues message only reads. Only the standalone /issue page can post after showing the account, visibility and draft. Deploy the trusted page before enabling the editor change.

## Set it up

1. Make a GitHub App (GitHub: Settings, Developer settings, GitHub Apps, New GitHub App), owned by
   gocoderio:
   - Homepage URL: `https://gocoder.io`
   - Callback URL: `https://commit.gocoder.io/callback`
   - Expire user authorization tokens: on
   - Request user authorization (OAuth) during installation: on
   - Webhook: off
   - Repository permissions: Contents, Read and write (Metadata, Read-only, comes with it)
   - Where can this GitHub App be installed: Any account, so that people can use it on their own
     repositories, or Only on this account
2. Install the app on `gocoderio/gocoder` (Install App, Only select repositories).
3. Put the app's Client ID in `GITHUB_CLIENT_ID` in `wrangler.jsonc`, and its address for installing
   (`https://github.com/apps/<its name>/installations/new`) in `GITHUB_APP_URL`.
4. Make a client secret (the app's settings, Credentials, Client secrets, New secret), and give it to the
   Worker, from this folder:

   ```bash
   npx wrangler@4 secret put GITHUB_CLIENT_SECRET
   npx wrangler@4 deploy
   ```

   `custom_domain` in `wrangler.jsonc` makes `commit.gocoder.io` the Worker's address, in the gocoder.io
   zone on Cloudflare.
5. Protect `main` on GitHub (Settings, Branches, a rule for `main` that requires a pull request), so that
   only a person puts a change on gocoder.io.

Then on `https://test.gocoder.io/app/`: `await gocoder.github.signIn()` gives the address to sign in at,
and `await gocoder.github.status()` says `signedIn: true` after that.

## Deploy

The standalone page shows the repository, destination and full source SHA. A passkey with user verification is required for every deployment, including test. The Worker checks the GitHub user and push permission, source and destination again, then writes the approved SHA. A new prompt replaces that user's prior challenge. A confirmation expires after 90 seconds and is consumed once. Merge is unchanged.

### Before enabling deployment

1. Create a separate GitHub App for deployments. Disable webhooks, grant only repository Contents read and write (plus automatic Metadata read), and install on selected repositories only. Keep the sign-in App separate.
2. In the commit Worker's Settings → Variables and Secrets, set DEPLOY_APP_CLIENT_ID to the deployment App's Client ID. Generate a private key for that App and store the entire downloaded RSA PEM as the secret DEPLOY_APP_PRIVATE_KEY. Keep it out of source, chat and logs. The Worker finds the installation and requests a temporary token for just the verified repository after each passkey check.
3. Configure DEPLOY_KEYS once per repository in the Worker. Keep the numeric repository ID and allowed branch mappings. New accounts need no user list. Keep existing users entries in place. Their approved keys remain authoritative across enabled repositories. Conflicting keys block setup and deployment until the operator verifies identity and reconciles the records. Include legacy entries when resetting a lost key.

    {"owner/repo":{"repoId":123,"sources":{"deploy/test":"test","deploy/production":"main"}}}

4. In GoCoder open Deploy and choose Set up deployment passkey. Sign in with GitHub, create the passkey and confirm it on your device. This works even with no changes waiting. The same passkey works across enabled repositories where GitHub grants you push permission. For each deployment, review the destination and commit, then confirm with your device. Canceling never deploys.

   Recovery: use your synced passkey on another device if possible. There is no replacement through a signed-in session. For a lost key, secure the GitHub account and revoke old sessions first. After independent identity verification, a service operator can clear the passkey and pending challenge together in the deploy:<numeric GitHub ID> Durable Object. Enroll again before deploying.

5. Restrict creation, updates, force pushes and deletion of deploy/* in GitHub. Allow only the dedicated deployment App to bypass the ruleset. Protect workflow changes and reruns separately. Verify ordinary users cannot push deployment refs and confirm a test deployment with a passkey before enabling production.

Optional test deployment codes

Set DEPLOY_CODE_SECRET as a dedicated Worker secret with at least 32 random bytes encoded as base64. Without it the passkey flow stays available. Rotating it requires setting up codes again. Open /deploy?setup, verify your passkey and enter the setup key in Apple Passwords for commit.gocoder.io. Confirm with the current six digits. Use the next code to deploy. Replace or disable codes here with your passkey. Never share setup keys or codes with a chat.

Only deploy/test accepts codes. Codes are less phishing-resistant than passkeys and do not themselves sign the commit. The Worker checks the exact pending request and GitHub permissions. RFC 6238 uses SHA-1, six digits and the current 30-second interval. Five failures in five minutes block code attempts. Each account stores a random salt and last accepted time step. The Worker derives the seed using its secret, the account and passkey. A pending replacement expires after five minutes and leaves existing codes active until confirmed.

The existing Durable Object binding uses a separate deploy: namespace inaccessible through public relay URLs. It holds one public credential and at most one pending challenge per user, with no GitHub credentials. Only the standalone commit.gocoder.io page requests WebAuthn. After cancellation or branch movement, review again for a fresh prompt.


With a Cloudflare Turnstile widget the page also asks Cloudflare whether the visitor is a person, before the
button works. That is optional: make a widget for the domain, put its site key in `TURNSTILE_SITE_KEY` in
`wrangler.jsonc`, and its secret key in the Worker's secret `TURNSTILE_SECRET`. An empty site key leaves it out.

To set it up, put a workflow like this in the project, as `.github/workflows/deploy.yml`, with GitHub's own
editor or git: the GitHub App may not change workflows. Put the keys that it needs in the repository's
Settings, Secrets and variables, Actions.

```yaml
name: Deploy
on:
  push:
    branches: ['deploy/*']
permissions:
  contents: read
concurrency:
  group: ${{ github.ref }}
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: npm ci && npm test && npm run build
      # The step of your host. This one is of Cloudflare Pages.
      - run: npx --yes wrangler@4 pages deploy dist --project-name=my-project --branch=${GITHUB_REF_NAME#deploy/}
        env:
          CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

## Test it

```bash
node --test commit/page.test.mjs
```

## Try it on your own computer

`PARENTS` lists the GoCoder sites that may use the page. To use it from `./scripts/serve.sh`, add
`http://localhost:8080` to it in a Worker of your own, with a GitHub App whose callback is that Worker's
address.
