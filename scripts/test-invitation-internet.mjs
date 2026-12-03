import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
const install = process.env.CLIENT_INSTALL;
const resources = resolve(install ? join(install, "resources") : "resources");
const { InvitationHost } = await import(pathToFileURL(join(resources, "managed-agent", "admin-host.mjs")).href);
const profile = await mkdtemp(join(tmpdir(), "openbot-transport-check-"));
const host = new InvitationHost({
  profile,
  account: () => "transport-fixture",
  tunnelBinary: resolve(
    install ? join(resources, "managed-tunnel", "cloudflared.exe") : ".openbot-build/managed-tunnel/cloudflared.exe",
  ),
  upstream: async () => [{ id: "fixture", name: "Internet test" }],
});
try {
  const origin = await host.start("transport-fixture", "temporary", "");
  const url = origin + "/v1/assigned-agent";
  let error;
  let reachable = false;
  for (let i = 0; i < 30 && !reachable; i++) {
    try {
      const reply = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(3000) });
      reachable = reply.status === 401;
      error = "HTTP " + reply.status;
    } catch (cause) {
      error = cause.cause?.code ?? cause.name;
    }
    if (!reachable) await delay(1800);
  }
  assert.ok(reachable, "Temporary address could not reach the empty bridge: " + error);
  const destination = join(profile, "test.openbot-agent");
  await host.save("transport-fixture", "fixture", "test", {
    chooseFile: async () => destination,
    replace: async () => false,
    eligible: () => true,
  });
  const { token } = JSON.parse(await readFile(destination, "utf8"));
  const request = () =>
    fetch(url, {
      headers: { authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
  assert.equal((await (await request()).json()).name, "Internet test");
  await host.revoke("transport-fixture", "test", async () => true);
  assert.equal((await request()).status, 401);
  console.log("An invitation reached the temporary HTTPS host. Revocation ended access.");
} finally {
  host.stop();
}
