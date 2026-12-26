import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { buildPermissionOutputs, evaluateBotPolicy } from "../src/bot-policy.js";
import { loadConfig } from "../src/loader.js";

describe("loadConfig", () => {
  it("loads and validates the repository config/", () => {
    const config = loadConfig(process.cwd());
    assert.equal(config.org.organization, "0trust-Learn-It");
    assert.equal(config.org.broker_app.name, "0trust-app-broker");
    assert.ok(config.teams.length >= 2);
    assert.ok(config.repos.length >= 1);
    assert.ok(config.bots.length >= 3);
  });

  it("rejects privileged bot profile callable outside control plane repo", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "org-test-"));
    try {
      fs.cpSync(path.join(process.cwd(), "schemas"), path.join(tmp, "schemas"), {
        recursive: true,
      });
      fs.cpSync(path.join(process.cwd(), "config"), path.join(tmp, "config"), {
        recursive: true,
      });
      fs.writeFileSync(
        path.join(tmp, "config/bots/org-reconciler.yaml"),
        [
          "name: org-reconciler",
          "require_main_ref: true",
          "allowed_caller_repos:",
          "  - 0trust-Learn-It/other-repo",
          "allowed_target_repos:",
          '  - "*"',
          "permissions:",
          "  administration: write",
          "",
        ].join("\n")
      );
      assert.throws(() => loadConfig(tmp), /may only be called from/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe("evaluateBotPolicy", () => {
  it("blocks non-main ref when require_main_ref is true", () => {
    const config = loadConfig(process.cwd());
    assert.throws(
      () =>
        evaluateBotPolicy(config.bots, {
          profileName: "org-reconciler",
          callerRepo: "0trust-Learn-It/org",
          callerRef: "refs/heads/feature",
          targetRepos: ["0trust-Learn-It/org"],
        }),
      /requires refs\/heads\/main/
    );
  });

  it("blocks unauthorized target repos", () => {
    const config = loadConfig(process.cwd());
    assert.throws(
      () =>
        evaluateBotPolicy(config.bots, {
          profileName: "pr-automation",
          callerRepo: "0trust-Learn-It/org",
          callerRef: "refs/heads/main",
          targetRepos: ["0trust-Learn-It/unlisted-repo"],
        }),
      /is not allowed/
    );
  });

  it("allows valid caller, ref, and target repo", () => {
    const config = loadConfig(process.cwd());
    const profile = evaluateBotPolicy(config.bots, {
      profileName: "pr-automation",
      callerRepo: "0trust-Learn-It/org",
      callerRef: "refs/heads/main",
      targetRepos: ["0trust-Learn-It/org"],
    });
    assert.equal(profile.name, "pr-automation");
  });

  it("allows wildcard target only for profiles configured with '*'", () => {
    const config = loadConfig(process.cwd());
    const reconciler = evaluateBotPolicy(config.bots, {
      profileName: "org-reconciler",
      callerRepo: "0trust-Learn-It/org",
      callerRef: "refs/heads/main",
      targetRepos: ["*"],
    });
    assert.equal(reconciler.name, "org-reconciler");
    const outputs = buildPermissionOutputs(reconciler);
    assert.equal(outputs.permission_administration, "write");
    assert.equal(outputs.permission_members, "write");
    assert.equal(outputs.permission_pull_requests, undefined);

    assert.throws(
      () =>
        evaluateBotPolicy(config.bots, {
          profileName: "pr-automation",
          callerRepo: "0trust-Learn-It/org",
          callerRef: "refs/heads/main",
          targetRepos: ["*"],
        }),
      /is not allowed/
    );
  });
});
