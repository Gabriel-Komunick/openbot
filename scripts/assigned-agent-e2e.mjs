import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createManagedServer, grant, openStore } from "../resources/managed-agent/host.mjs";

const folder = await mkdtemp(join(tmpdir(), "openbot-assigned-"));
const db = openStore(join(folder, "db"));
const sent = [];
let release;
let signalEntered;
const entered = new Promise((resolve) => {
  signalEntered = resolve;
});
const server = createManagedServer(db, async (path, body) => {
  if (path === "/v1/recipient-agents")
    return [
      { id: "a", name: "Ada" },
      { id: "b", name: "Bea" },
    ];
  sent.push({ path, body });
  if (body.question === "wait") {
    signalEntered();
    await new Promise((resolve) => {
      release = resolve;
    });
  }
  return { answer: "Answer to " + body.question };
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
async function issue(user, agent) {
  const file = join(folder, randomUUID() + ".openbot-agent");
  grant(db, user, agent, origin, file);
  return JSON.parse(await readFile(file, "utf8")).token;
}
const call = (token, data, path = "/v1/assigned-agent") =>
  fetch(origin + path, {
    method: data ? "POST" : "GET",
    headers: { authorization: "Bearer " + token, "content-type": "application/json" },
    ...(data ? { body: JSON.stringify(data) } : {}),
  });
try {
  const a = await issue("Person-A", "a");
  const b = await issue("Person-B", "b");
  assert.equal((await call(a).then((r) => r.json())).name, "Ada");
  assert.equal((await call("invalid")).status, 401);
  assert.equal((await call(a, undefined, "/v1/agents")).status, 404);
  const first = { id: randomUUID(), text: "hello" };
  assert.equal((await call(a, { ...first, agent: "b" })).status, 400);
  assert.equal((await call(a, first)).status, 200);
  assert.equal((await call(a, first)).status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].path, "/v1/agents/a/recipient-reply");
  assert.deepEqual(sent[0].body.earlier, []);
  assert.equal((await call(a, { ...first, text: "changed" })).status, 409);
  assert.deepEqual((await call(b).then((r) => r.json())).turns, []);
  assert.equal((await call(a, { id: randomUUID(), text: "next" })).status, 200);
  assert.deepEqual(sent.at(-1).body.earlier, [{ question: "hello", answer: "Answer to hello" }]);
  const pending = call(a, { id: randomUUID(), text: "wait" });
  await entered;
  assert.equal((await call(a, { id: randomUUID(), text: "other" })).status, 409);
  const next = await issue("PERSON-A", "b");
  assert.equal((await call(a)).status, 401);
  release();
  assert.equal((await pending).status, 401);
  assert.deepEqual((await call(next).then((r) => r.json())).turns, []);
  const db2 = openStore(join(folder, "db"));
  db2.prepare("DELETE FROM recipients WHERE recipient=?").run("person-a");
  db2.close();
  assert.equal((await call(next)).status, 401);
  assert.equal((await call(b)).status, 200);
  assert.equal(sent.length, 3);
  const out = join(".openbot-build", "assigned-agent");
  await mkdir(out, { recursive: true });
  await writeFile(
    join(out, "report.json"),
    JSON.stringify({ passed: true, provider: "fixture", calls: sent.length }) + "\n",
  );
  process.stdout.write("Assigned-agent gateway checks passed.\n");
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  db.close();
}
