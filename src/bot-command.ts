import { Octokit } from "octokit";
import { loadConfig } from "./loader.js";
import type { FullConfig } from "./types.js";

export const BOT_MENTION = "@0trust-auto";
export const BOT_MENTIONS = ["@0trust-auto", "@0trust-app-broker"] as const;

export type ParsedCommand =
  | { kind: "ping" }
  | { kind: "help" }
  | { kind: "status" }
  | { kind: "whoami" }
  | { kind: "audit" }
  | { kind: "label"; label: string }
  | { kind: "unknown"; raw: string };

const MENTION_LINE_RE = /^(@0trust-auto|@0trust-app-broker)(?:\s+(.+))?$/i;

export function parseBotCommand(commentBody: string): ParsedCommand | null {
  let inCodeFence = false;
  let after = "";
  let matched = false;

  for (const rawLine of commentBody.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith("```")) {
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) continue;

    const match = line.match(MENTION_LINE_RE);
    if (match) {
      matched = true;
      after = (match[2] ?? "").trim();
      break;
    }
  }

  if (!matched) return null;
  if (!after) return { kind: "help" };

  const parts = after.split(/\s+/);
  const cmd = (parts[0] ?? "").toLowerCase();
  const arg = parts[1] ?? "";

  switch (cmd) {
    case "ping":
    case "/ping":
      return { kind: "ping" };
    case "help":
    case "/help":
      return { kind: "help" };
    case "status":
    case "/status":
      return { kind: "status" };
    case "whoami":
    case "/whoami":
      return { kind: "whoami" };
    case "audit":
    case "/audit":
      return { kind: "audit" };
    case "label":
    case "/label":
      return { kind: "label", label: arg.toLowerCase() };
    default:
      return { kind: "unknown", raw: sanitizeCommandToken(cmd) };
  }
}

export function sanitizeCommandToken(raw: string): string {
  return raw.replace(/[^a-z0-9/_-]/gi, "").slice(0, 32);
}

export function formatHelpMarkdown(): string {
  return [
    `### ${BOT_MENTION} Commands`,
    "",
    "| Command | Description |",
    "| :--- | :--- |",
    `| \`${BOT_MENTION} ping\` | Smoke test — confirms the broker app responded |`,
    `| \`${BOT_MENTION} /status\` | Shows PR check & security scan statuses |`,
    `| \`${BOT_MENTION} /whoami\` | Shows your handle, association, and declared org teams |`,
    `| \`${BOT_MENTION} /audit\` | Zero-Trust scorecard for the files changed in this PR |`,
    `| \`${BOT_MENTION} /label <name>\` | Adds an allowlisted org label (\`security\`, \`dependencies\`, \`automation\`) |`,
    `| \`${BOT_MENTION} /help\` | Shows this help message |`,
    "",
    "_Also accepts `@0trust-app-broker`. Runs via the `pr-automation` profile (no admin or members write permissions)._",
  ].join("\n");
}

export function buildAuditScorecard(
  files: Array<{ filename: string; patch?: string }>,
  checksSummary: { passed: number; failed: number; pending: number }
): string {
  const paths = files.map((f) => f.filename);
  const touchesBots = paths.some((p) => p.startsWith("config/bots/"));
  const touchesTeamsOrRepos = paths.some(
    (p) => p.startsWith("config/teams/") || p.startsWith("config/repos/")
  );
  const touchesGrants = paths.some((p) => p.startsWith("config/access-grants/"));
  const touchesControlPlane = paths.some(
    (p) => p.startsWith(".github/workflows/") || p.startsWith("src/") || p.startsWith("schemas/")
  );
  const mentionsAdmin = files.some((f) =>
    (f.patch ?? "")
      .split("\n")
      .some((line) => line.startsWith("+") && !line.startsWith("+++") && /\badmin\b/.test(line))
  );

  const lines = [
    "### Zero-Trust PR Audit Scorecard",
    "",
    "| Signal | Result |",
    "| :--- | :--- |",
    `| Files changed | ${files.length} |`,
    `| Touches \`config/bots/\` | ${touchesBots ? "⚠️ Yes (verify policy scope)" : "✅ No"} |`,
    `| Touches \`config/teams/\` or \`config/repos/\` | ${touchesTeamsOrRepos ? "ℹ️ Yes (org structure)" : "✅ No"} |`,
    `| Touches \`config/access-grants/\` | ${touchesGrants ? "ℹ️ Yes (JIT grant)" : "✅ No"} |`,
    `| Touches workflows / \`src/\` / \`schemas/\` | ${touchesControlPlane ? "⚠️ Yes (control plane)" : "✅ No"} |`,
    `| Added lines referencing \`admin\` | ${mentionsAdmin ? "⚠️ Yes (double-check least privilege)" : "✅ No"} |`,
    `| Check runs | ${checksSummary.passed} passed · ${checksSummary.failed} failed · ${checksSummary.pending} pending |`,
  ];
  return lines.join("\n");
}

function findDeclaredTeams(config: FullConfig, username: string): string[] {
  const result: string[] = [];
  for (const team of config.teams) {
    if (team.maintainers.includes(username)) {
      result.push(`${team.slug} (maintainer)`);
    } else if (team.members.includes(username)) {
      result.push(`${team.slug} (member)`);
    }
  }
  return result;
}

function summarizeChecks(
  checkRuns: Array<{ name: string; status: string; conclusion: string | null }>
): { passed: number; failed: number; pending: number; table: string } {
  let passed = 0;
  let failed = 0;
  let pending = 0;

  const rows = checkRuns.map((run) => {
    let icon = "⏳ pending";
    if (run.status === "completed") {
      if (run.conclusion === "success" || run.conclusion === "neutral" || run.conclusion === "skipped") {
        icon = `✅ ${run.conclusion}`;
        passed += 1;
      } else {
        icon = `❌ ${run.conclusion ?? "failed"}`;
        failed += 1;
      }
    } else {
      pending += 1;
    }
    return `| \`${run.name}\` | ${icon} |`;
  });

  const table =
    rows.length === 0
      ? "_No check runs reported yet for the current PR commit._"
      : ["| Check | Status |", "| :--- | :--- |", ...rows].join("\n");

  return { passed, failed, pending, table };
}

async function main(): Promise<void> {
  const commentBody = process.env.COMMENT_BODY ?? "";
  const command = parseBotCommand(commentBody);
  if (!command) {
    console.log("Comment does not mention bot; skipping.");
    return;
  }

  const author = process.env.COMMENT_AUTHOR ?? "unknown";
  const authorAssociation = process.env.AUTHOR_ASSOCIATION ?? "NONE";
  const allowedAssociations = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
  if (!allowedAssociations.has(authorAssociation)) {
    console.log(`Ignoring command from untrusted author_association "${authorAssociation}".`);
    return;
  }

  const brokerToken = process.env.BROKER_TOKEN;
  const readToken = process.env.GITHUB_READ_TOKEN || brokerToken;
  const repoFull = process.env.GITHUB_REPOSITORY ?? "";
  const prNumber = Number(process.env.PR_NUMBER ?? "0");
  const runUrl = process.env.RUN_URL ?? "";

  if (!brokerToken || !repoFull || !prNumber) {
    throw new Error("BROKER_TOKEN, GITHUB_REPOSITORY, and PR_NUMBER are required.");
  }

  const [owner, repo] = repoFull.split("/");
  if (!owner || !repo) {
    throw new Error(`Invalid GITHUB_REPOSITORY "${repoFull}".`);
  }

  const config = loadConfig();
  const brokerOctokit = new Octokit({ auth: brokerToken });
  const readOctokit = new Octokit({ auth: readToken });

  // author_association MEMBER only means "org member"; require real repo permission.
  const { data: perm } = await brokerOctokit.rest.repos.getCollaboratorPermissionLevel({
    owner,
    repo,
    username: author,
  });
  if (!["admin", "maintain", "write"].includes(perm.permission)) {
    console.log(`Ignoring command from @${author}: repo permission "${perm.permission}" is below write.`);
    return;
  }

  let reply = "";

  switch (command.kind) {
    case "ping":
      reply = `Pong @${author}! \`0trust-app-broker\` is online (profile: \`pr-automation\`, down-scoped token, no admin perms).${
        runUrl ? `\n\n[View workflow run](${runUrl})` : ""
      }`;
      break;
    case "help":
      reply = formatHelpMarkdown();
      break;
    case "whoami": {
      const teams = findDeclaredTeams(config, author);
      reply = [
        `### Who am I (@${author})`,
        "",
        `- **GitHub association:** \`${authorAssociation}\``,
        `- **Can run bot commands:** ✅ Yes`,
        `- **Declared teams in \`config/teams/\`:** ${
          teams.length > 0 ? teams.map((t) => `\`${t}\``).join(", ") : "_none declared_"
        }`,
      ].join("\n");
      break;
    }
    case "status": {
      const { data: pr } = await brokerOctokit.rest.pulls.get({
        owner,
        repo,
        pull_number: prNumber,
      });
      const { data: checks } = await readOctokit.rest.checks.listForRef({
        owner,
        repo,
        ref: pr.head.sha,
        per_page: 100,
      });
      const summary = summarizeChecks(checks.check_runs);
      reply = [
        "### PR Check & Security Status",
        "",
        summary.table,
        "",
        `Summary: **${summary.passed} passed**, **${summary.failed} failed**, **${summary.pending} pending**${
          runUrl ? ` · [Bot run](${runUrl})` : ""
        }`,
      ].join("\n");
      break;
    }
    case "audit": {
      const { data: pr } = await brokerOctokit.rest.pulls.get({
        owner,
        repo,
        pull_number: prNumber,
      });
      const files = await brokerOctokit.paginate(brokerOctokit.rest.pulls.listFiles, {
        owner,
        repo,
        pull_number: prNumber,
        per_page: 100,
      });
      const { data: checks } = await readOctokit.rest.checks.listForRef({
        owner,
        repo,
        ref: pr.head.sha,
        per_page: 100,
      });
      const summary = summarizeChecks(checks.check_runs);
      reply = buildAuditScorecard(files, summary);
      break;
    }
    case "label": {
      const allowedLabels = (config.org.defaults.default_labels ?? []).map((l) => l.name);
      if (!command.label || !allowedLabels.includes(command.label)) {
        reply = `Label \`${command.label || "(missing)"}\` is not in the allowlist. Allowed labels: ${allowedLabels
          .map((l) => `\`${l}\``)
          .join(", ")}.`;
      } else {
        await brokerOctokit.rest.issues.addLabels({
          owner,
          repo,
          issue_number: prNumber,
          labels: [command.label],
        });
        reply = `Added label \`${command.label}\` to PR #${prNumber}.`;
      }
      break;
    }
    case "unknown":
      reply = `Unknown command \`${command.raw}\`.\n\n${formatHelpMarkdown()}`;
      break;
  }

  await brokerOctokit.rest.issues.createComment({
    owner,
    repo,
    issue_number: prNumber,
    body: reply,
  });

  console.log(`Replied to PR #${prNumber} for command "${command.kind}" from @${author}.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
