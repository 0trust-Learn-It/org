import fs from "node:fs";
import { GitHubAdapter } from "./github.js";
import { loadConfig } from "./loader.js";
import { buildPlan, formatPlanMarkdown } from "./planner.js";

function writeStepSummary(markdown: string): void {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    fs.appendFileSync(summaryPath, `${markdown}\n`);
  }
}

async function main(): Promise<void> {
  const command = process.argv[2] ?? "validate";
  const config = loadConfig();

  if (command === "validate") {
    console.log(
      `Validated config for "${config.org.organization}": ` +
        `${config.teams.length} team(s), ${config.repos.length} repo(s), ` +
        `${config.accessGrants.length} access grant(s), ${config.bots.length} bot profile(s).`
    );
    return;
  }

  if (command !== "plan" && command !== "apply" && command !== "expire-grants") {
    throw new Error(`Unknown command "${command}". Expected: validate | plan | apply | expire-grants`);
  }

  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error("GITHUB_TOKEN is required for plan, apply, and expire-grants commands.");
  }

  const mode = command === "expire-grants" ? "expire-grants" : "reconcile";
  const dryRun = command === "plan" || process.env.DRY_RUN === "true";

  const adapter = new GitHubAdapter(token, config.org.organization);
  const actual = await adapter.readActualState(config);
  const actions = buildPlan(config, actual, { mode });
  const markdown = formatPlanMarkdown(actions, dryRun ? `${mode} (dry-run)` : mode);

  console.log(markdown);
  writeStepSummary(markdown);

  if (dryRun || actions.length === 0) {
    return;
  }

  await adapter.applyActions(actions);
  console.log(`\nApplied ${actions.length} action(s) successfully.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
