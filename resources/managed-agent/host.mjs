import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const digest = (value) => createHash("sha256").update(value).digest("hex");
const TIMEOUT = 180_000;
const fail = (status, message) => Object.assign(new Error(message), { status });

function profileDir() {
  if (process.platform === "win32")
    return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "OpenBot Cliente");
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "OpenBot");
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "OpenBot");
}

export function openStore(file) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=5000;
    PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS recipients (
      recipient TEXT PRIMARY KEY, agent TEXT NOT NULL, channel TEXT NOT NULL UNIQUE, token_hash TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS turns (
      channel TEXT NOT NULL, id TEXT NOT NULL, question TEXT NOT NULL, answer TEXT,
      status TEXT NOT NULL, started INTEGER NOT NULL, PRIMARY KEY(channel,id));
    CREATE INDEX IF NOT EXISTS turns_history ON turns(channel,started);
    CREATE UNIQUE INDEX IF NOT EXISTS turns_in_progress ON turns(channel) WHERE status='pending';`);
  return db;
}

export function grant(db, recipient, agent, origin, destination, expectedChannel) {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
  )
    throw new Error("Use an HTTPS origin or http://127.0.0.1 with a port for a local test.");
  if (!recipient.trim() || recipient.length > 254 || !/^[\w-]{1,128}$/.test(agent))
    throw new Error("Invalid recipient or agent ID.");
  const token = randomBytes(32).toString("base64url");
  db.exec("BEGIN IMMEDIATE");
  let wrote = false;
  try {
    if (expectedChannel !== undefined) {
      const current = db.prepare("SELECT channel FROM recipients WHERE recipient=?").get(recipient.trim().toLowerCase());
      if ((current?.channel ?? null) !== expectedChannel) throw new Error("assignmentChanged");
    }
    db.prepare(`INSERT INTO recipients(recipient,agent,channel,token_hash) VALUES(?,?,?,?)
      ON CONFLICT(recipient) DO UPDATE SET agent=excluded.agent, channel=excluded.channel, token_hash=excluded.token_hash`).run(
      recipient.trim().toLowerCase(),
      agent,
      randomUUID(),
      digest(token),
    );
    writeFileSync(destination, JSON.stringify({ version: 1, origin, token }) + "\n", { flag: "wx", mode: 0o600 });
    wrote = true;
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    if (wrote) unlinkSync(destination);
    throw error;
  }
}

export async function callOpenBot(path, body, directory = process.env.OPENBOT_AUTOMATION_DIR || join(profileDir(), "automation")) {
  const [address, secret] = await Promise.all(["url", "token"].map((name) => readFile(join(directory, name), "utf8")));
  const url = new URL(address.trim());
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url.origin) || url.href !== url.origin + "/")
    throw new Error("Invalid local OpenBot address.");
  const response = await fetch(url.origin + path, {
    method: body ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT),
    headers: { authorization: "Bearer " + secret.trim(), "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw fail(response.status === 429 ? 429 : 503, "The host agent could not answer.");
  return response.json();
}

async function readMessage(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw fail(415, "Use JSON.");
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 20_000) throw fail(413, "Message too long.");
    chunks.push(chunk);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw fail(400, "Invalid message.");
  }
  if (
    !value ||
    Object.keys(value).some((key) => key !== "id" && key !== "text") ||
    typeof value.id !== "string" ||
    !/^[a-f0-9-]{36}$/i.test(value.id) ||
    typeof value.text !== "string" ||
    !value.text.trim() ||
    value.text.length > 4000
  )
    throw fail(400, "Invalid message.");
  return { id: value.id, text: value.text.trim() };
}

function history(db, channel) {
  return db
    .prepare("SELECT id,question,answer,status FROM turns WHERE channel=? ORDER BY rowid DESC LIMIT 100")
    .all(channel)
    .reverse();
}

function context(turns, question) {
  const earlier = [];
  let bytes = Buffer.byteLength(JSON.stringify({ question, earlier }));
  for (const turn of turns.toReversed()) {
    if (turn.status !== "done") continue;
    const pair = { question: turn.question, answer: turn.answer.slice(0, 4000) };
    bytes += Buffer.byteLength(JSON.stringify(pair)) + 1;
    if (bytes > 30000 || earlier.length === 20) break;
    earlier.unshift(pair);
  }
  return earlier;
}

export function createManagedServer(db, upstream = callOpenBot, ready = () => true) {
  const lookup = db.prepare("SELECT agent,channel FROM recipients WHERE token_hash=?");
  const expire = db.prepare("UPDATE turns SET status='failed' WHERE channel=? AND status='pending' AND started<?");
  return createServer(async (req, res) => {
    const send = (code, body) => {
      res.writeHead(code, {
        "content-type": "application/json",
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.url !== "/v1/assigned-agent" || !["GET", "POST"].includes(req.method)) return send(404, {});
      if (!ready()) return send(503, {});
      const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization ?? "");
      const hash = match && digest(match[1]);
      const assignment = hash && lookup.get(hash);
      if (!assignment) return send(401, {});
      const { channel, agent } = assignment;
      expire.run(channel, Date.now() - TIMEOUT - 10_000);
      if (req.method === "GET") {
        const agents = await upstream("/v1/recipient-agents");
        const assigned = agents.find((item) => item.id === agent);
        if (!lookup.get(hash)) return send(401, {});
        if (!assigned) return send(503, {});
        return send(200, { name: assigned.name, turns: history(db, channel) });
      }
      const { id, text } = await readMessage(req);
      if (!lookup.get(hash)) return send(401, {});
      const previous = db.prepare("SELECT question,status FROM turns WHERE channel=? AND id=?").get(channel, id);
      if (previous) return send(previous.question === text ? 200 : 409, { status: previous.status });
      const inserted = db
        .prepare("INSERT OR IGNORE INTO turns(channel,id,question,status,started) VALUES(?,?,?,'pending',?)")
        .run(channel, id, text, Date.now());
      if (!inserted.changes) return send(409, {});
      try {
        const earlier = context(history(db, channel), text);
        const { answer } = await upstream("/v1/agents/" + encodeURIComponent(agent) + "/recipient-reply", {
          question: text,
          earlier,
        });
        if (typeof answer !== "string" || !answer.trim()) throw new Error("Missing answer.");
        db.prepare("UPDATE turns SET status='done',answer=? WHERE channel=? AND id=? AND status='pending'").run(
          answer.slice(0, 32000),
          channel,
          id,
        );
      } catch (error) {
        db.prepare("UPDATE turns SET status='failed' WHERE channel=? AND id=?").run(channel, id);
        throw error;
      }
      return lookup.get(hash) ? send(200, { status: "done" }) : send(401, {});
    } catch (error) {
      send([400, 413, 415, 429].includes(error.status) ? error.status : 503, {});
    }
  });
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (command === "agents") {
    const agents = await callOpenBot("/v1/recipient-agents");
    process.stdout.write(agents.map(({ id, name }) => id + "\t" + name).join("\n") + "\n");
    return;
  }
  const db = openStore(process.env.OPENBOT_MANAGED_DB || join(profileDir(), "managed-agent", "access.sqlite"));
  if (command === "grant" && args.length === 4) {
    const agents = await callOpenBot("/v1/recipient-agents");
    if (!agents.some(({ id }) => id === args[1])) throw new Error("Select an agent listed by the agents command.");
    grant(db, ...args);
  } else if (command === "revoke" && args.length === 1) {
    db.prepare("DELETE FROM recipients WHERE recipient=?").run(args[0].trim().toLowerCase());
  } else if (command === "serve" && args.length <= 1) {
    const port = Number(args[0] ?? 8787);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid port.");
    createManagedServer(db).listen(port, "127.0.0.1", () =>
      process.stdout.write("Listening on 127.0.0.1:" + port + "\n"),
    );
    return;
  } else
    throw new Error(
      "Use agents | serve [port] | grant RECIPIENT AGENT_ID HTTPS_ORIGIN NEW_INVITE_FILE | revoke RECIPIENT",
    );
  db.close();
}

if (process.argv[1]?.endsWith("host.mjs") && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  });
}
