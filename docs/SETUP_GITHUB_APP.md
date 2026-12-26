# One-Time Setup: Shared Broker GitHub App (`org-broker-bot`)

GitHub does not provide a headless API to create a GitHub App without a one-time org-owner click. Do this once to enable live reconciliation, JIT expiry sweeps, and repo scaffolding.

## 1. Create the GitHub App

1. Go to **GitHub → `0trust-Learn-It` → Settings → Developer settings → GitHub Apps → New GitHub App**.
2. Fill in:
   - **GitHub App name:** `0trust-learn-it-broker` (must be globally unique on GitHub)
   - **Homepage URL:** `https://github.com/0trust-Learn-It/org`
   - **Webhook:** Uncheck **Active** (all compute runs in GitHub Actions; no webhook server needed)
3. Set **Repository permissions**:
   - **Administration:** Read and write *(for creating repos & managing settings/labels)*
   - **Contents:** Read and write *(for scaffolding template files & bot PRs)*
   - **Issues:** Read and write *(for labels & issue automation)*
   - **Metadata:** Read-only *(required)*
   - **Pull requests:** Read and write *(for PR comments & bot PRs)*
4. Set **Organization permissions**:
   - **Members:** Read and write *(for creating teams, memberships, and team→repo roles)*
5. Under **Where can this GitHub App be installed?**: select **Only on this account**.
6. Click **Create GitHub App**.

## 2. Generate a Private Key & Install the App

1. On the App page, note the **App ID**.
2. Scroll to **Private keys → Generate a private key** (downloads a `.pem` file — **never commit it!**).
3. Click **Install App → `0trust-Learn-It` → All repositories** (required so the reconciler can scaffold new repos and revoke expired grants; individual workflows still **down-scope** tokens to the exact repos and permissions they need).

## 3. Add GitHub Actions Organization Secrets

Go to **`0trust-Learn-It` → Settings → Secrets and variables → Actions → New organization secret**:

1. `ORG_BROKER_APP_ID`: the numeric App ID
   - Repository access: **Selected repositories → `org`** (expand only when opted-in repos need `pr-automation`)
2. `ORG_BROKER_APP_PRIVATE_KEY`: full contents of the downloaded `.pem` file
   - Repository access: **Selected repositories → `org`**

Delete the downloaded `.pem` file from your local disk once stored in GitHub Secrets.

## 4. Enable Branch Protection on `0trust-Learn-It/org` (`main`)

Since `org` is **public** on GitHub Free, branch protection & rulesets are free:
1. Go to **`0trust-Learn-It/org` → Settings → Rules → Rulesets → New branch ruleset**.
2. Target `main` and enable:
   - Restrict deletions & block force pushes
   - Require a pull request before merging (at least 1 approval + require review from Code Owners)
   - Require status checks to pass (`validate`)

## 5. Verify

1. Open **Actions → Reconcile Org State → Run workflow** with `dry_run: true`.
2. Inspect the generated Markdown plan in the job summary.
3. Once the dry-run looks right, set `dry_run: false` (or merge a PR touching `config/`).
