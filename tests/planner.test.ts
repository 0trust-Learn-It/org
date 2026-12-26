import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPlan } from "../src/planner.js";
import type { ActualState, FullConfig } from "../src/types.js";

function baseConfig(): FullConfig {
  return {
    org: {
      organization: "0trust-Learn-It",
      broker_app: {
        name: "0trust-app-broker",
        app_id_secret: "ORG_BROKER_APP_ID",
        private_key_secret: "ORG_BROKER_APP_PRIVATE_KEY",
      },
      defaults: {
        team_privacy: "closed",
        repo_visibility: "private",
        delete_branch_on_merge: true,
        default_branch: "main",
        default_labels: [{ name: "security", color: "d93f0b" }],
      },
    },
    teams: [
      {
        slug: "platform",
        name: "platform",
        description: "Platform team",
        privacy: "closed",
        maintainers: ["alice"],
        members: ["bob"],
        repositories: { "new-svc": "maintain" },
      },
    ],
    repos: [
      {
        name: "new-svc",
        description: "New service",
        visibility: "public",
        template: "local:standard-repo",
        topics: ["platform"],
      },
    ],
    accessGrants: [],
    bots: [],
  };
}

describe("buildPlan", () => {
  it("plans create team, member, repo, label, topics, and role for empty actual state", () => {
    const empty: ActualState = { teams: {}, repos: {} };
    const actions = buildPlan(baseConfig(), empty, { mode: "reconcile" });
    const kinds = actions.map((a) => a.kind);
    assert.ok(kinds.includes("team.create"));
    assert.ok(kinds.includes("team.membership.set"));
    assert.ok(kinds.includes("repo.create"));
    assert.ok(kinds.includes("repo.label.create"));
    assert.ok(kinds.includes("repo.topics.set"));
    assert.ok(kinds.includes("team.repo.set"));
  });

  it("revokes expired JIT access grants in expire-grants mode", () => {
    const config = baseConfig();
    config.accessGrants = [
      {
        id: "temp-bob",
        repository: "new-svc",
        principal_type: "user",
        principal: "bob",
        role: "push",
        reason: "Temporary release support",
        expires_at: "2026-01-01T00:00:00Z",
      },
    ];
    const actual: ActualState = {
      teams: {},
      repos: {
        "new-svc": {
          name: "new-svc",
          description: "New service",
          visibility: "public",
          has_issues: true,
          has_wiki: false,
          has_projects: false,
          delete_branch_on_merge: true,
          topics: ["platform"],
          archived: false,
          labels: ["security"],
          collaborators: { bob: "push" },
          teams: {},
        },
      },
    };
    const actions = buildPlan(config, actual, {
      mode: "expire-grants",
      now: new Date("2026-01-02T00:00:00Z"),
    });
    assert.equal(actions.length, 1);
    assert.deepEqual(actions[0], {
      kind: "user.repo.revoke",
      username: "bob",
      repo: "new-svc",
      reason: 'JIT grant "temp-bob" expired at 2026-01-01T00:00:00Z',
    });
  });

  it("never deletes unmanaged teams or repos", () => {
    const actual: ActualState = {
      teams: {
        unmanaged: {
          slug: "unmanaged",
          name: "unmanaged",
          description: "",
          privacy: "closed",
          memberships: {},
          repositories: {},
        },
      },
      repos: {},
    };
    const actions = buildPlan(baseConfig(), actual, { mode: "reconcile" });
    assert.ok(actions.every((a) => !a.kind.includes("delete")));
  });
});
