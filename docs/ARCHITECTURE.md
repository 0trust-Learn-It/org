# Architecture (`0trust-Learn-It/org`)

## Overview

`0trust-Learn-It/org` is a GitOps self-serve control plane running purely on **GitHub Actions** with a **TypeScript + Octokit** reconciler and a **single centralized GitHub App (`0trust-app-broker`)**.

```mermaid
flowchart LR
    Dev["Developer / Issue Form"] -->|PR| Config["config/ (YAML + JSON Schema)"]
    Config -->|PR check| Validate["validate.yml + reusable-security-scan.yml"]
    Validate -->|Approved merge to main| Reconcile["reconcile.yml"]
    Reconcile -->|Down-scoped 1h token| Broker["0trust-app-broker (Shared Broker App)"]
    Broker --> GH["GitHub Org API (teams, repos, roles, labels)"]
    Cron["jit-expiry.yml (every 6h)"] -->|Revoke expired grants| Broker
```

## Trust Boundaries

1. **Untrusted PRs (`validate.yml`, `reusable-security-scan.yml`)**:
   - Run with read-only `GITHUB_TOKEN` only.
   - Never receive `ORG_BROKER_APP_PRIVATE_KEY`.
2. **Trusted Control Plane (`reconcile.yml`, `jit-expiry.yml`)**:
   - Runs strictly on `refs/heads/main` (or manual `workflow_dispatch`).
   - Mints a short-lived (1h), down-scoped installation token via `actions/create-github-app-token`.
3. **Bot Profile Policy (`config/bots/*.yaml` + `src/bot-policy.ts`)**:
   - Admin profiles (`administration: write` or `members: write`) are validated by `src/loader.ts` to require `require_main_ref: true` and `allowed_caller_repos: ["0trust-Learn-It/org"]`.
   - `reconcile.yml`, `jit-expiry.yml`, and `reusable-run-bot.yml` enforce the profile at runtime via `src/bot-policy.ts` and feed its exact `permission_*` outputs straight into `actions/create-github-app-token` (no duplicated permission lists in workflow YAML).
4. **Public Repo Hygiene**:
   - Branch protection / rulesets + `CODEOWNERS` protect `main` (available free on public GitHub repos).
   - No secrets, private keys, or personal emails in Git.
