import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildAuditScorecard, parseBotCommand } from "../src/bot-command.js";

describe("parseBotCommand", () => {
  it("returns null when bot is not mentioned", () => {
    assert.equal(parseBotCommand("looks good to me!"), null);
  });

  it("parses ping, help, status, whoami, audit, and label commands", () => {
    assert.deepEqual(parseBotCommand("@0trust-auto ping"), { kind: "ping" });
    assert.deepEqual(parseBotCommand("@0trust-app-broker ping"), { kind: "ping" });
    assert.deepEqual(parseBotCommand("@0trust-app-broker"), { kind: "help" });
    assert.deepEqual(parseBotCommand("hey @0trust-app-broker /status"), { kind: "status" });
    assert.deepEqual(parseBotCommand("@0trust-app-broker /whoami"), { kind: "whoami" });
    assert.deepEqual(parseBotCommand("@0trust-app-broker /audit"), { kind: "audit" });
    assert.deepEqual(parseBotCommand("@0trust-app-broker /label security"), {
      kind: "label",
      label: "security",
    });
    assert.deepEqual(parseBotCommand("@0trust-app-broker /nope"), {
      kind: "unknown",
      raw: "/nope",
    });
  });
});

describe("buildAuditScorecard", () => {
  it("flags privileged bot policy changes and added admin references", () => {
    const scorecard = buildAuditScorecard(
      [
        { filename: "config/bots/pr-automation.yaml", patch: "+  administration: write\n" },
        { filename: "config/teams/dev.yaml", patch: "+  org: admin\n" },
      ],
      { passed: 5, failed: 0, pending: 0 }
    );
    assert.ok(scorecard.includes("Touches `config/bots/` | ⚠️ Yes"));
    assert.ok(scorecard.includes("Added lines referencing `admin` | ⚠️ Yes"));
    assert.ok(scorecard.includes("5 passed · 0 failed · 0 pending"));
  });

  it("reports clean scorecard for low-risk changes", () => {
    const scorecard = buildAuditScorecard(
      [{ filename: "README.md", patch: "+hello world\n" }],
      { passed: 5, failed: 0, pending: 0 }
    );
    assert.ok(scorecard.includes("Touches `config/bots/` | ✅ No"));
    assert.ok(scorecard.includes("Added lines referencing `admin` | ✅ No"));
  });
});
