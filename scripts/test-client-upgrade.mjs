import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const host = join(process.env.CLIENT_INSTALL, "resources", "managed-agent", "host.mjs");
const { grant, openStore } = await import(pathToFileURL(host).href);
const db = openStore(join(process.env.APPDATA, "OpenBot Cliente", "managed-agent", "access.sqlite"));
const file = join(process.env.RUNNER_TEMP, "upgrade-test.openbot-agent");
try {
  if (process.argv[2] === "seed") grant(db, "upgrade-client", "existing", "http://127.0.0.1:8787", file);
  else {
    const { token } = JSON.parse(await readFile(file, "utf8"));
    const hash = createHash("sha256").update(token).digest("hex");
    assert.equal(
      db.prepare("SELECT agent FROM recipients WHERE recipient=? AND token_hash=?").get("upgrade-client", hash)?.agent,
      "existing",
    );
    console.log("The upgraded installation can read the original assignment and token.");
  }
} finally {
  db.close();
}
