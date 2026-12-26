import fs from "node:fs";
import { loadConfig } from "./loader.js";
import type { BotProfileConfig } from "./types.js";

export interface BotPolicyCheckInput {
  profileName: string;
  callerRepo: string;
  callerRef: string;
  targetRepos: string[];
}

export function evaluateBotPolicy(
  profiles: BotProfileConfig[],
  input: BotPolicyCheckInput
): BotProfileConfig {
  const profile = profiles.find((p) => p.name === input.profileName);
  if (!profile) {
    throw new Error(`Unknown bot profile "${input.profileName}". Register it in config/bots/.`);
  }
  if (profile.require_main_ref && input.callerRef !== "refs/heads/main") {
    throw new Error(
      `Bot profile "${profile.name}" requires refs/heads/main, got "${input.callerRef}".`
    );
  }
  if (!profile.allowed_caller_repos.includes(input.callerRepo)) {
    throw new Error(
      `Caller repo "${input.callerRepo}" is not authorized to use bot profile "${profile.name}".`
    );
  }
  const allowAllTargets = profile.allowed_target_repos.includes("*");
  if (!allowAllTargets) {
    for (const target of input.targetRepos) {
      if (target === "*" || !profile.allowed_target_repos.includes(target)) {
        throw new Error(
          `Target repo "${target}" is not allowed for bot profile "${profile.name}".`
        );
      }
    }
  }
  return profile;
}

export function buildPermissionOutputs(profile: BotProfileConfig): Record<string, string> {
  const outputs: Record<string, string> = {};
  for (const [permission, level] of Object.entries(profile.permissions)) {
    outputs[`permission_${permission}`] = level;
  }
  return outputs;
}

function writeOutput(key: string, value: string): void {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (outputPath) {
    fs.appendFileSync(outputPath, `${key}=${value}\n`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const profileName = process.env.BOT_PROFILE ?? "";
  const callerRepo = process.env.CALLER_REPO ?? "";
  const callerRef = process.env.CALLER_REF ?? "";
  const targetRepos = (process.env.TARGET_REPOS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (targetRepos.length === 0) {
    throw new Error("TARGET_REPOS must list at least one owner/repo or '*'.");
  }

  const config = loadConfig();
  const profile = evaluateBotPolicy(config.bots, {
    profileName,
    callerRepo,
    callerRef,
    targetRepos,
  });

  // Empty string instructs actions/create-github-app-token to scope to all installed org repos.
  const shortRepos = targetRepos.includes("*")
    ? ""
    : targetRepos.map((full) => full.split("/")[1] ?? full).join(",");

  writeOutput("repositories", shortRepos);
  writeOutput("permissions_json", JSON.stringify(profile.permissions));
  for (const [key, value] of Object.entries(buildPermissionOutputs(profile))) {
    writeOutput(key, value);
  }

  console.log(
    `Authorized bot profile "${profile.name}" for ${callerRepo} (${callerRef}) -> ${targetRepos.join(", ")}`
  );
}
