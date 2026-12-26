# One-Time Setup: Shared Broker GitHub App (`0trust-app-broker`)

GitHub does not provide a headless API to create or install a GitHub App without org-owner clicks. Use the automated manifest helper to cut setup down to **1 command + 2 browser clicks** (and **never write a `.pem` file to disk**).

## Recommended: Automated Bootstrap (`npm run bootstrap-app`)

### Prerequisites
- `gh auth status` logged in as an `0trust-Learn-It` org owner with `admin:org` scope.

### Steps
1. Preview the manifest (optional):
   ```bash
   npm run bootstrap-app -- --dry-run
   ```
2. Run the bootstrap helper:
   ```bash
   npm run bootstrap-app
   ```
   *(Optional: pass `-- --name my-unique-broker-name` if the default name is already taken on GitHub.)*
3. **Browser click 1:** Click **Create GitHub App** in the tab that opens (every permission is pre-filled).
   - GitHub redirects back to `http://127.0.0.1:<port>/callback`.
   - The script exchanges the temporary code in memory and saves `ORG_BROKER_APP_ID` and `ORG_BROKER_APP_PRIVATE_KEY` directly to `0trust-Learn-It` Organization Secrets (scoped only to repo `org`) via `gh secret set` stdin.
4. **Browser click 2:** In the second tab that opens (`https://github.com/apps/<slug>/installations/new`), install the app on **`0trust-Learn-It` → All repositories**.
   - Individual workflows still **down-scope** every minted 1-hour token to the exact repos and permissions they need.

---

## Manual Fallback

If you prefer clicking through GitHub Settings manually:
1. Go to **`0trust-Learn-It` → Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Set:
   - **Webhook:** uncheck **Active**
   - **Repository permissions:** `Administration: write`, `Contents: write`, `Issues: write`, `Metadata: read`, `Pull requests: write`
   - **Organization permissions:** `Members: write`
   - **Where can this GitHub App be installed?:** Only on this account
3. Generate a private key, install the app on `0trust-Learn-It`, and store:
   - `ORG_BROKER_APP_ID`
   - `ORG_BROKER_APP_PRIVATE_KEY`
   as **Organization Secrets** with repository access set to **Selected repositories → `org`**.
4. Delete the downloaded `.pem` file from disk.

---

## Verify

1. Open **Actions → Reconcile Org State → Run workflow** with `dry_run: true`.
2. Inspect the generated Markdown plan in the job summary.
3. Once it looks right, run with `dry_run: false` (or merge a PR touching `config/`).

---

## Keyless auth: Workload Federation (current setup)

Workflows no longer store `ORG_BROKER_APP_PRIVATE_KEY`. They request an OIDC token (`id-token: write`) and `actions/create-github-app-token` exchanges it for an installation token using `client-id: ${{ vars.BROKER_APP_CLIENT_ID }}`.

Create these workload federation policies once, in **App settings -> Credentials -> Workload federation** (an org owner or app manager; GitHub Actions issuer; the app must be private). Each policy trusts one workflow file in one repo on one branch:

| Workflow file | Repository | Branch | Environment |
| :--- | :--- | :--- | :--- |
| `.github/workflows/reconcile.yml` | `0trust-Learn-It/org` | `main` | `org-admin` |
| `.github/workflows/jit-expiry.yml` | `0trust-Learn-It/org` | `main` | `org-jit` |
| `.github/workflows/bot-command.yml` | `0trust-Learn-It/org` | `main` | (none) |

Environments: `org-admin` (deployment branch `main`, required reviewer) gates every live apply; `org-jit` (deployment branch `main`, no reviewer) lets the scheduled expiry sweep run unattended.

After the policies exist and a dry-run succeeds, delete the App's private key and the `ORG_BROKER_APP_*` org secrets. Fallback if federation misbehaves: generate a key and store it only as an `org-admin` environment secret.
