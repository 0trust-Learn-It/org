# `0trust-Learn-It/org`

Self-serve GitHub organization control plane for **`0trust-Learn-It`** — declarative teams, repository roles, time-bound (JIT) access grants, repo scaffolding, and reusable bot/security workflows powered by **TypeScript + Octokit** and **GitHub Actions**.

> **Public repository hygiene:** Never commit secrets, GitHub App private keys, personal emails, or internal incident notes. Use GitHub handles and secret *names* only.

## Quick Start

```bash
npm ci
npm run typecheck
npm run validate
npm test
```

Dry-run reconciliation locally (requires a token with org read access):

```bash
GITHUB_TOKEN="$(gh auth token)" npm run plan
```

## Layout

```text
.
├── .github/
│   ├── CODEOWNERS
│   ├── ISSUE_TEMPLATE/         # No-YAML self-serve forms (team, role, repo)
│   └── workflows/
│       ├── validate.yml                 # PR schema + typecheck + tests (+ plan comment)
│       ├── reconcile.yml                # Apply config/ changes on merge to main
│       ├── jit-expiry.yml               # Daily cron to revoke expired access-grants
│       ├── reusable-security-scan.yml   # Gitleaks, Semgrep, Trivy, actionlint
│       └── reusable-run-bot.yml         # Policy-checked broker token runner
├── config/
│   ├── org.yaml                # Organization metadata, broker app refs & defaults
│   ├── teams/                  # Declarative teams & repo role assignments
│   ├── repos/                  # Managed repositories & scaffolding definitions
│   ├── access-grants/          # Time-bound JIT grants (with expires_at)
│   └── bots/                   # Down-scoped logical bot profiles using the shared broker app
├── schemas/                    # JSON Schemas validated on every PR
├── src/                        # TypeScript + Octokit reconciler
├── templates/standard-repo/    # Baseline files copied when scaffolding a new repo
├── tests/                      # Unit tests (loader + planner)
└── docs/
    ├── ARCHITECTURE.md
    └── SETUP_GITHUB_APP.md     # One-time setup for 0trust-app-broker & Org Secrets
```

## Bot Model: Shared Broker App (1 App + Scoped Profiles)

This org uses **one centralized GitHub App** (`0trust-app-broker`, secrets `ORG_BROKER_APP_ID` and `ORG_BROKER_APP_PRIVATE_KEY`).

Instead of creating a new GitHub App for every automation, each file under `config/bots/*.yaml` defines a **scoped profile** specifying:
- **`allowed_caller_repos`**: which repos may invoke that profile via `reusable-run-bot.yml`
- **`allowed_target_repos`**: which repos the minted token may touch
- **`permissions`**: exact **down-scoped** GitHub App token permissions (1-hour TTL via `actions/create-github-app-token`)
- **`require_main_ref`**: enforces trusted `refs/heads/main` only (mandatory for admin profiles)

| Profile | Permissions | Caller Scope | Purpose |
| :--- | :--- | :--- | :--- |
| `readonly-audit` | read-only | `0trust-Learn-It/org` | Audits, drift reports, inventory checks |
| `pr-automation` | contents/PRs/issues write | opted-in repos | PR comments, labels, pin bumps, auto-fix PRs |
| `org-reconciler` | admin/members write | `0trust-Learn-It/org` (`main` only) | Teams, roles, JIT revocations, repo scaffolding |

See [docs/SETUP_GITHUB_APP.md](docs/SETUP_GITHUB_APP.md) to register `0trust-app-broker` once and configure Organization Secrets.

## Safety Defaults

- **Non-destructive by default:** The reconciler creates/updates resources declared in `config/` and never deletes unmanaged teams, repos, or members.
- **GitHub Free compatible:** Uses the 5 built-in repository roles (`pull`, `triage`, `push`, `maintain`, `admin`).
- **PR security scans use read-only `GITHUB_TOKEN`:** Untrusted PR workflows never receive the broker private key.
- **Dry-run before apply:** PR checks validate and preview changes; apply runs strictly on `main`.
