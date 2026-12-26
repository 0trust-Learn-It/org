import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { loadConfig } from "./loader.js";

export interface AppManifest {
  name: string;
  url: string;
  redirect_url: string;
  public: boolean;
  default_permissions: Record<string, "read" | "write">;
  default_events: string[];
}

export interface ConvertedAppResponse {
  id: number;
  slug: string;
  name: string;
  pem: string;
}

export function buildBrokerManifest(org: string, redirectUrl: string, appName?: string): AppManifest {
  const defaultName = `${org.toLowerCase()}-broker`.slice(0, 34);
  return {
    name: (appName?.trim() || defaultName).slice(0, 34),
    url: `https://github.com/${org}/org`,
    redirect_url: redirectUrl,
    public: false,
    default_permissions: {
      administration: "write",
      contents: "write",
      issues: "write",
      members: "write",
      metadata: "read",
      pull_requests: "write",
    },
    default_events: [],
  };
}

const HTML_ENTITY_MAP: Readonly<Record<string, string>> = {
  "&": "&amp;",
  '"': "&quot;",
  "'": "&#39;",
  "<": "&lt;",
  ">": "&gt;",
};

export function escapeHtmlAttr(value: string): string {
  let out = "";
  for (const ch of value) {
    out += HTML_ENTITY_MAP[ch] ?? ch;
  }
  return out;
}

export function renderManifestFormHtml(actionUrl: string, manifest: AppManifest): string {
  const escapedAction = escapeHtmlAttr(actionUrl);
  const escapedManifest = escapeHtmlAttr(JSON.stringify(manifest));
  return [
    "<!doctype html>",
    '<html lang="en"><head><meta charset="utf-8"><title>Create Shared Broker App</title></head>',
    "<body>",
    `<p>Redirecting to GitHub to create <strong>${escapeHtmlAttr(manifest.name)}</strong>...</p>`,
    `<form id="manifest-form" action="${escapedAction}" method="post">`,
    `  <input type="hidden" name="manifest" value="${escapedManifest}" />`,
    '  <button type="submit">Continue to GitHub</button>',
    "</form>",
    "<script>document.getElementById('manifest-form').submit();</script>",
    "</body></html>",
  ].join("\n");
}

function openBrowser(url: string): void {
  const cmd =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  spawnSync(cmd, args, { stdio: "ignore", shell: false });
}

function setOrgSecret(org: string, secretName: string, secretValue: string): void {
  // Pipe secret value via stdin so private keys never appear in process argv.
  const result = spawnSync(
    "gh",
    ["secret", "set", secretName, "--org", org, "--visibility", "selected", "--repos", "org"],
    { input: secretValue, encoding: "utf8", shell: false }
  );
  if (result.status !== 0) {
    throw new Error(
      `Failed to set GitHub org secret "${secretName}": ${result.stderr || result.stdout || "unknown error"}`
    );
  }
}

async function exchangeManifestCode(code: string): Promise<ConvertedAppResponse> {
  const response = await fetch(
    `https://api.github.com/app-manifests/${encodeURIComponent(code)}/conversions`,
    {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "0trust-learn-it-org-bootstrap",
      },
    }
  );
  if (!response.ok) {
    throw new Error(`Manifest conversion failed with HTTP ${response.status}`);
  }
  const data = (await response.json()) as Partial<ConvertedAppResponse>;
  if (!data.id || !data.slug || !data.pem) {
    throw new Error("Manifest conversion response was missing id, slug, or pem.");
  }
  return {
    id: data.id,
    slug: data.slug,
    name: data.name ?? data.slug,
    pem: data.pem,
  };
}

function parseArgValue(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) {
    return process.argv[idx + 1];
  }
  return undefined;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const org = config.org.organization;
  const { app_id_secret: appIdSecret, private_key_secret: privateKeySecret } =
    config.org.broker_app;
  const dryRun = process.argv.includes("--dry-run");
  const customName = parseArgValue("--name") ?? process.env.APP_NAME;

  if (dryRun) {
    const manifest = buildBrokerManifest(org, "http://127.0.0.1:<port>/callback", customName);
    console.log(JSON.stringify(manifest, null, 2));
    console.log(
      `\nDry-run only. Would store secrets ${appIdSecret} and ${privateKeySecret} on org "${org}" (selected repo: org).`
    );
    return;
  }

  const state = crypto.randomBytes(16).toString("hex");
  const server = http.createServer();

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const { port } = server.address() as AddressInfo;
  const startUrl = `http://127.0.0.1:${port}/`;
  const redirectUrl = `http://127.0.0.1:${port}/callback`;
  const manifest = buildBrokerManifest(org, redirectUrl, customName);
  const githubManifestAction = `https://github.com/organizations/${encodeURIComponent(
    org
  )}/settings/apps/new?state=${state}`;

  let completed = false;
  server.on("request", (req, res) => {
    const reqUrl = new URL(req.url ?? "/", startUrl);

    if (reqUrl.pathname === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(renderManifestFormHtml(githubManifestAction, manifest));
      return;
    }

    if (reqUrl.pathname === "/callback" && !completed) {
      const code = reqUrl.searchParams.get("code");
      const returnedState = reqUrl.searchParams.get("state");
      if (!code || returnedState !== state) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Invalid callback state or missing code.");
        return;
      }

      completed = true;
      void (async () => {
        try {
          const converted = await exchangeManifestCode(code);
          setOrgSecret(org, appIdSecret, String(converted.id));
          setOrgSecret(org, privateKeySecret, converted.pem);

          const installUrl = `https://github.com/apps/${encodeURIComponent(
            converted.slug
          )}/installations/new`;

          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            [
              "<!doctype html>",
              '<html lang="en"><head><meta charset="utf-8"><title>Broker App Created</title></head>',
              "<body>",
              `<h2>Created ${escapeHtmlAttr(converted.name)} (App ID: ${converted.id})</h2>`,
              `<p>Secrets <code>${escapeHtmlAttr(appIdSecret)}</code> and <code>${escapeHtmlAttr(privateKeySecret)}</code> saved to <strong>${escapeHtmlAttr(org)}</strong> (selected repo: <code>org</code>). No private key was written to disk.</p>`,
              `<p><strong>Final step (1 click):</strong> <a href="${escapeHtmlAttr(installUrl)}">Install on ${escapeHtmlAttr(org)}</a></p>`,
              "</body></html>",
            ].join("\n")
          );

          console.log(`\nCreated GitHub App "${converted.name}" (App ID: ${converted.id}).`);
          console.log(`Saved org secrets ${appIdSecret} and ${privateKeySecret} (scoped to repo: org).`);
          console.log(`\nFinal step (1 browser click): install the app on ${org}:`);
          console.log(`  ${installUrl}`);
          openBrowser(installUrl);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          console.error(message);
          res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          res.end(`Bootstrap failed: ${message}`);
          process.exitCode = 1;
        } finally {
          server.close();
        }
      })();
      return;
    }

    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not found");
  });

  console.log(`Starting local GitHub App Manifest server at ${startUrl}`);
  console.log("Click 'Create GitHub App' in the browser tab that opens...");
  openBrowser(startUrl);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
