import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const { cloudflared } = JSON.parse(await readFile(new URL("../native-runtime.lock.json", import.meta.url), "utf8"));
const artifact = cloudflared.artifacts["win32-x64"];
const output = ".openbot-build/managed-tunnel";
await mkdir(output, { recursive: true });
await writeFile(join(output, "quick.yml"), "{}\n");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function prepare(name, url, hash) {
  const path = join(output, name);
  if (
    await readFile(path)
      .then((bytes) => digest(bytes) === hash)
      .catch(() => false)
  )
    return;
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (!response.ok) throw Error("Cannot download " + name + ": " + response.status);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (digest(bytes) !== hash) throw Error("Checksum mismatch for " + name);
  const temporary = path + "." + randomUUID();
  try {
    await writeFile(temporary, bytes, { flag: "wx" });
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
await prepare(
  artifact.executable,
  cloudflared.repository + "/releases/download/" + cloudflared.version + "/" + artifact.asset,
  artifact.binarySha256,
);
await prepare(
  "LICENSE",
  "https://raw.githubusercontent.com/cloudflare/cloudflared/" + cloudflared.version + "/LICENSE",
  cloudflared.licenseSha256,
);
