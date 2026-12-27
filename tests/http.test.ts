import { test } from "node:test";
import assert from "node:assert/strict";
import { cloudMedia, signedDownload } from "../server/media";
import { clerkAuth } from "../server/auth";

test("invalid bearer tokens cannot authenticate", async () => {
  await assert.rejects(clerkAuth("https://example.com", { jwtKey: "invalid" })("not-a-session"));
});

test("Cloudinary download URL is signed, authenticated and expires in one minute", () => {
  cloudMedia("example", "test-key", "test-secret");
  const before = Math.floor(Date.now() / 1000);
  const url = new URL(signedDownload("run", "2-before"));
  assert.equal(url.protocol, "https:");
  assert.equal(url.searchParams.get("public_id"), "browser-agent/run/2-before");
  assert.equal(url.searchParams.get("type"), "authenticated");
  assert.ok(url.searchParams.get("signature"));
  assert.ok(Number(url.searchParams.get("expires_at")) >= before + 60);
  assert.ok(Number(url.searchParams.get("expires_at")) <= Math.floor(Date.now() / 1000) + 60);
  assert.doesNotMatch(url.href, /test-secret/);
});
