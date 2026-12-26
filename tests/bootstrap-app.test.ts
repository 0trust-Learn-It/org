import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildBrokerManifest,
  escapeHtmlAttr,
  renderManifestFormHtml,
} from "../src/bootstrap-app.js";

describe("bootstrap-app", () => {
  it("builds a least-privilege private broker app manifest", () => {
    const manifest = buildBrokerManifest(
      "0trust-Learn-It",
      "http://127.0.0.1:4321/callback",
      "my-custom-broker-app"
    );
    assert.equal(manifest.name, "my-custom-broker-app");
    assert.equal(manifest.public, false);
    assert.equal(manifest.redirect_url, "http://127.0.0.1:4321/callback");
    assert.deepEqual(manifest.default_events, []);
    assert.equal(manifest.default_permissions.administration, "write");
    assert.equal(manifest.default_permissions.members, "write");
    assert.equal(manifest.default_permissions.metadata, "read");
  });

  it("escapes HTML attributes safely when rendering the manifest form", () => {
    const escaped = escapeHtmlAttr('a&b"c\'d<e>f');
    assert.equal(escaped, "a&amp;b&quot;c&#39;d&lt;e&gt;f");

    const html = renderManifestFormHtml(
      "https://github.com/organizations/0trust-Learn-It/settings/apps/new?state=abc",
      buildBrokerManifest("0trust-Learn-It", "http://127.0.0.1:4321/callback")
    );
    assert.ok(html.includes('name="manifest"'));
    assert.ok(html.includes("&quot;default_permissions&quot;"));
  });
});
