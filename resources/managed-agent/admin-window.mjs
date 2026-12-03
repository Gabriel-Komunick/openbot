import { randomUUID } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { app, BrowserWindow, dialog, session } from "electron";
import { InvitationHost } from "./admin-host.mjs";
import { adminText } from "./admin-text.mjs";

const page = "https://invitation-admin.invalid";
const files = new Map([
  ["/", ["admin.html", "text/html"]],
  ["/admin.css", ["admin.css", "text/css"]],
  ["/admin.js", ["admin.js", "text/javascript"]],
  ["/admin-text.mjs", ["admin-text.mjs", "text/javascript"]],
]);
let host;
let panel;
let panelOwner;

export function invitationAccountChanged(owner) {
  if (host?.active && host.active.owner !== owner) host.stop();
  if (panel && panelOwner !== owner) panel.destroy();
}

export function stopInvitationHost() {
  host?.stop();
}

export function openInvitationAdmin(
  options,
  resources = app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "resources"),
) {
  const owner = options.account();
  invitationAccountChanged(owner);
  if (panel && !panel.isDestroyed()) {
    panel.show();
    panel.focus();
    return;
  }
  const binary = app.isPackaged
    ? join(resources, "managed-tunnel", "cloudflared.exe")
    : join(app.getAppPath(), ".openbot-build", "managed-tunnel", "cloudflared.exe");
  host ??= new InvitationHost({
    profile: app.getPath("userData"),
    account: options.account,
    tunnelBinary: process.platform === "win32" && process.arch === "x64" ? binary : null,
  });
  const locale = options.locale === "pt" ? "pt" : "en";
  const text = adminText[locale];
  const isolated = session.fromPartition("invitation-admin-" + randomUUID());
  const window = new BrowserWindow({
    width: 750,
    height: 790,
    minWidth: 500,
    minHeight: 510,
    title: text.title,
    autoHideMenuBar: true,
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  panel = window;
  panelOwner = owner;
  window.removeMenu();
  isolated.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on("will-download", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  const confirm = async (message) => {
    const result = await dialog.showMessageBox(window, {
      type: "question",
      message,
      buttons: [text.cancel, text.confirm],
      defaultId: 0,
      cancelId: 0,
    });
    return result.response === 1;
  };
  const eligible = (id) => !window.isDestroyed() && options.agents().some((agent) => agent.id === id && agent.enabled);
  let busy = false;
  isolated.protocol.handle("https", async (request) => {
    const url = new URL(request.url);
    if (url.origin !== page || url.search) return new Response(null, { status: 404 });
    const file = files.get(url.pathname);
    if (request.method === "GET" && file)
      return new Response(await readFile(join(resources, "managed-agent", file[0])), {
        headers: {
          "content-type": file[1] + "; charset=utf-8",
          "x-content-type-options": "nosniff",
          "content-security-policy":
            "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
        },
      });
    const reply = (value, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store" } });
    if (url.pathname === "/status" && request.method === "GET") {
      if (!owner || owner !== options.account()) return reply({ locale, signedIn: false });
      try {
        return reply({
          locale,
          signedIn: true,
          ...host.status(owner),
          agents: options.agents(),
          models: options.models(),
        });
      } catch (err) {
        return reply({ locale, error: err.message === "ownerOnly" ? "ownerOnly" : "failed" }, 403);
      }
    }
    if (request.method !== "POST" || request.headers.get("content-type") !== "application/json") return reply({}, 405);
    if (!owner || owner !== options.account() || window.isDestroyed()) return reply({ error: "signIn" }, 403);
    if (busy) return reply({ error: "busy" }, 409);
    busy = true;
    try {
      const data = await request.json();
      if (!data || typeof data !== "object" || Array.isArray(data)) throw Error("invalid");
      if (window.isDestroyed()) throw Error("signIn");
      host.database(owner);
      const agent = options.agents().find((item) => item.id === data.agent);
      switch (url.pathname) {
        case "/create": {
          const model = options.models().find((item) => item.provider === data.provider && item.id === data.model);
          if (
            !model ||
            typeof data.name !== "string" ||
            !data.name.trim() ||
            data.name.length > 80 ||
            typeof data.description !== "string" ||
            !data.description.trim() ||
            data.description.length > 2000
          )
            throw Error("createFields");
          return reply({
            id: await options.create(data.name.trim(), data.description.trim(), model.provider, model.id),
          });
        }
        case "/enable":
          if (!agent) throw Error("selectAgent");
          if (!agent.enabled && (await confirm(text.enableConfirm.replace("{name}", agent.name)))) {
            host.requireAccount(owner);
            await options.enable(agent.id);
          }
          return reply({});
        case "/start": {
          const tokens = [];
          if (host.status(owner).legacy) {
            if (!(await confirm(text.legacyHelp))) return reply({});
            const selected = await dialog.showOpenDialog(window, {
              title: text.legacyTitle,
              properties: ["openFile", "multiSelections"],
              filters: [{ name: "OpenBot", extensions: ["openbot-agent"] }],
            });
            if (selected.canceled) return reply({});
            for (const path of selected.filePaths) {
              const file = await open(path, "r");
              try {
                const { size } = await file.stat();
                if (size > 8192) throw Error("legacyProof");
                const invitation = JSON.parse(await file.readFile("utf8"));
                if (invitation.version !== 1 || !/^[A-Za-z0-9_-]{43}$/.test(invitation.token))
                  throw Error("legacyProof");
                tokens.push(invitation.token);
              } finally {
                await file.close();
              }
            }
          }
          return reply({ origin: await host.start(owner, data.mode, data.domain, tokens) });
        }
        case "/release":
          if (await confirm(text.releaseConfirm)) host.release(owner);
          return reply({});
        case "/stop":
          if (await confirm(text.stopConfirm)) {
            host.requireAccount(owner);
            host.stop();
          }
          return reply({});
        case "/save": {
          if (typeof data.recipient !== "string" || !agent) throw Error("selectAgent");
          const saved = await host.save(owner, agent.id, data.recipient, {
            eligible,
            replace: (recipient) => confirm(text.replaceConfirm.replace("{name}", recipient)),
            chooseFile: async () => {
              const result = await dialog.showSaveDialog(window, {
                title: text.save,
                defaultPath: join(app.getPath("downloads"), "convite-" + randomUUID().slice(0, 8) + ".openbot-agent"),
                filters: [{ name: "OpenBot", extensions: ["openbot-agent"] }],
              });
              if (result.canceled || !result.filePath) return null;
              if (!result.filePath.toLowerCase().endsWith(".openbot-agent")) throw Error("extension");
              return result.filePath;
            },
          });
          return reply({ saved });
        }
        case "/revoke":
          if (typeof data.recipient !== "string") throw Error("recipientInvalid");
          await host.revoke(owner, data.recipient, (recipient) =>
            confirm(text.revokeConfirm.replace("{name}", recipient)),
          );
          return reply({});
        default:
          return reply({}, 404);
      }
    } catch (err) {
      const error = Object.hasOwn(text.errors, err.message)
        ? err.message
        : url.pathname === "/create"
          ? "createFailed"
          : "failed";
      return reply({ error }, 400);
    } finally {
      busy = false;
    }
  });
  window.once("closed", () => {
    isolated.protocol.unhandle("https");
    if (panel === window) panel = null;
  });
  void window.loadURL(page + "/");
}
