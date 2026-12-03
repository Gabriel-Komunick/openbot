import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { dirname, join } from "node:path";
import { callOpenBot, createManagedServer, grant, openStore } from "./host.mjs";

const localPort = 8787;
const failure = (code) => new Error(code);
export class InvitationHost {
  constructor({ profile, account, tunnelBinary, upstream }) {
    this.profile = profile;
    this.account = account;
    this.tunnelBinary = tunnelBinary;
    this.upstream = upstream ?? ((path, body) => callOpenBot(path, body, join(profile, "automation")));
    this.active = null;
    this.db = null;
  }

  requireAccount(owner) {
    if (!owner || this.account() !== owner) throw failure("signIn");
  }

  database(owner) {
    this.requireAccount(owner);
    if (!this.db) {
      this.db = openStore(join(this.profile, "managed-agent", "access.sqlite"));
      this.db.exec(
        "CREATE TABLE IF NOT EXISTS panel_owner(singleton INTEGER PRIMARY KEY CHECK(singleton=1), account TEXT NOT NULL)",
      );
    }
    const row = this.db.prepare("SELECT account FROM panel_owner WHERE singleton=1").get();
    if (row && row.account !== owner) throw failure("ownerOnly");
    return this.db;
  }

  status(owner) {
    const db = this.database(owner);
    const bound = Boolean(db.prepare("SELECT 1 FROM panel_owner").get());
    return {
      bound,
      legacy: !bound && Boolean(db.prepare("SELECT 1 FROM recipients LIMIT 1").get()),
      mode: this.active?.mode ?? "",
      origin: this.active?.origin ?? "",
      temporaryAvailable: Boolean(this.tunnelBinary),
      recipients: bound ? db.prepare("SELECT recipient, agent FROM recipients ORDER BY recipient").all() : [],
    };
  }

  checkLegacy(db, proofs) {
    if (db.prepare("SELECT 1 FROM panel_owner").get()) return;
    const rows = db.prepare("SELECT token_hash FROM recipients").all();
    if (rows.some((row) => !proofs.has(row.token_hash))) throw failure("legacyProof");
  }

  async start(owner, mode, domain, tokens = []) {
    if (this.active) throw failure("alreadyStarted");
    if (!["local", "temporary", "domain"].includes(mode)) throw failure("invalidMode");
    if (mode === "temporary" && !this.tunnelBinary) throw failure("tunnelUnavailable");
    if (mode === "domain") {
      let url;
      try {
        url = new URL(domain);
      } catch {
        throw failure("domainInvalid");
      }
      if (url.protocol !== "https:" || url.origin !== domain) throw failure("domainInvalid");
    }
    const db = this.database(owner);
    const proofs = new Set(tokens.map((token) => createHash("sha256").update(token).digest("hex")));
    this.checkLegacy(db, proofs);
    const session = { owner, mode, origin: "", tunnel: null, server: null };
    const check = () => {
      this.requireAccount(owner);
      if (this.active !== session) throw failure("stopped");
    };
    const server = createManagedServer(
      db,
      async (path, body) => {
        check();
        const result = await this.upstream(path, body);
        check();
        return result;
      },
      () => session.ready && this.active === session && this.account() === owner,
    );
    session.server = server;
    this.active = session;
    try {
      server.listen(mode === "temporary" ? 0 : localPort, "127.0.0.1");
      await once(server, "listening");
      check();
      const local = "http://127.0.0.1:" + server.address().port;
      session.origin =
        mode === "temporary" ? await this.openTunnel(session, local) : mode === "domain" ? domain : local;
      check();
      db.exec("BEGIN IMMEDIATE");
      try {
        this.database(owner);
        this.checkLegacy(db, proofs);
        db.prepare("INSERT OR IGNORE INTO panel_owner(singleton, account) VALUES(1, ?)").run(owner);
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
      session.ready = true;
      return session.origin;
    } catch (error) {
      if (this.active === session) this.stop();
      throw error.code === "EADDRINUSE" ? failure("portInUse") : error;
    }
  }

  openTunnel(session, local) {
    const args = [
      "tunnel",
      "--config",
      join(dirname(this.tunnelBinary), "quick.yml"),
      "--no-autoupdate",
      "--metrics",
      "127.0.0.1:0",
      "--protocol",
      "http2",
      "--url",
      local,
    ];
    const env = {};
    for (const key of [
      "SystemRoot",
      "WINDIR",
      "SystemDrive",
      "TEMP",
      "TMP",
      "USERPROFILE",
      "LOCALAPPDATA",
      "APPDATA",
      "HTTPS_PROXY",
      "HTTP_PROXY",
      "NO_PROXY",
    ]) {
      if (process.env[key]) env[key] = process.env[key];
    }
    const child = spawn(this.tunnelBinary, args, {
      env,
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
    });
    session.tunnel = child;
    return new Promise((resolve, reject) => {
      let buffer = "";
      let origin;
      let connected = false;
      const timer = setTimeout(() => {
        child.kill();
        reject(failure("tunnelFailed"));
      }, 75000);
      const ended = () => {
        clearTimeout(timer);
        if (this.active === session) this.stop();
        reject(failure("tunnelFailed"));
      };
      child.once("error", ended);
      child.once("exit", ended);
      child.stderr.setEncoding("utf8");
      child.stderr.on("data", (chunk) => {
        buffer = (buffer + chunk).slice(-8192);
        const url = buffer.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=[\s|])/);
        if (url) origin = url[0];
        if (buffer.includes("Registered tunnel connection")) connected = true;
        if (origin && connected) {
          clearTimeout(timer);
          resolve(origin);
        }
      });
    });
  }

  stop() {
    const session = this.active;
    this.active = null;
    if (!session) return;
    session.tunnel?.kill();
    session.server.close();
    session.server.closeAllConnections();
  }

  async save(owner, agent, recipient, { chooseFile, replace, eligible }) {
    const session = this.active;
    const db = this.database(owner);
    recipient = recipient.trim().toLowerCase();
    if (!recipient || recipient.length > 254) throw failure("recipientInvalid");
    if (!session?.origin || session.owner !== owner) throw failure("startFirst");
    if (!eligible(agent)) throw failure("enableFirst");
    const previous = db.prepare("SELECT channel FROM recipients WHERE recipient=?").get(recipient);
    if (previous && !(await replace(recipient))) return false;
    this.requireAccount(owner);
    const path = await chooseFile();
    if (!path) return false;
    this.requireAccount(owner);
    if (this.active !== session || !eligible(agent)) throw failure("assignmentChanged");
    try {
      grant(db, recipient, agent, session.origin, path, previous?.channel ?? null);
    } catch (error) {
      if (error.code === "EEXIST") throw failure("fileExists");
      throw error;
    }
    return true;
  }

  async revoke(owner, recipient, confirm) {
    const db = this.database(owner);
    if (!db.prepare("SELECT 1 FROM panel_owner WHERE account=?").get(owner)) throw failure("startFirst");
    const previous = db.prepare("SELECT channel FROM recipients WHERE recipient=?").get(recipient);
    if (previous && (await confirm(recipient))) {
      this.requireAccount(owner);
      db.prepare("DELETE FROM recipients WHERE recipient=? AND channel=?").run(recipient, previous.channel);
    }
  }

  release(owner) {
    const db = this.database(owner);
    if (
      this.active ||
      !db.prepare("DELETE FROM panel_owner WHERE account=? AND NOT EXISTS (SELECT 1 FROM recipients)").run(owner)
        .changes
    )
      throw failure("releaseBlocked");
  }
}
