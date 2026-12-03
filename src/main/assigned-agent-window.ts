import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { AppTranslate } from "@openbot/i18n";
import { Effect } from "effect";
import { app, BrowserWindow, dialog, safeStorage, session } from "electron";
import { writeFileAtomically } from "../backend/atomic-json-file";
import { readLimitedBody } from "../backend/limited-body";

const PAGE = "https://assigned-agent.invalid";
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
type Invitation = { origin: string; token: string };
let current: BrowserWindow | null = null;

function invitation(data: string): Invitation {
  const value = JSON.parse(data);
  if (value?.version !== 1 || typeof value.token !== "string" || !/^[\w-]{43}$/.test(value.token)) throw new Error();
  const url = new URL(value.origin);
  if (
    url.origin !== value.origin ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
  )
    throw new Error();
  return { origin: url.origin, token: value.token };
}

export function openAssignedAgentWindow(t: AppTranslate): void {
  if (current && !current.isDestroyed()) {
    current.show();
    current.focus();
    return;
  }
  const isolated = session.fromPartition("assigned-agent-" + randomUUID());
  const window = new BrowserWindow({
    width: 610,
    height: 740,
    minWidth: 380,
    minHeight: 420,
    title: t("menu.assignedAgent"),
    autoHideMenuBar: true,
    webPreferences: {
      session: isolated,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
    },
  });
  current = window;
  window.removeMenu();
  isolated.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  isolated.setPermissionCheckHandler(() => false);
  isolated.on("will-download", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  const assets = join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "resources"), "managed-agent");
  const saved = join(app.getPath("userData"), "assigned-agent-invite.enc");
  const canSave = safeStorage
    .isAsyncEncryptionAvailable()
    .then(
      (available) =>
        available && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text"),
    )
    .catch(() => false);
  let active: Promise<Invitation | null> = canSave
    .then(async (available) => {
      if (!available) return null;
      const decrypted = await safeStorage.decryptStringAsync(await readFile(saved));
      return invitation(decrypted.result);
    })
    .catch(() => null);
  let picking = false;
  const stopped = new AbortController();
  const files: Record<string, [string, string]> = {
    "/": ["chat.html", "text/html; charset=utf-8"],
    "/chat.js": ["chat.js", "text/javascript"],
    "/chat.css": ["chat.css", "text/css"],
  };
  isolated.protocol.handle("https", async (request) => {
    const url = new URL(request.url);
    const status = (code: number) => new Response(null, { status: code });
    if (url.origin !== PAGE || url.search) return status(404);
    const file = Object.hasOwn(files, url.pathname) ? files[url.pathname] : undefined;
    if (request.method === "GET" && file) {
      const source = await readFile(join(assets, file[0]), "utf8");
      return new Response(source, {
        headers: { "content-type": file[1], "content-security-policy": CSP, "x-content-type-options": "nosniff" },
      });
    }
    if (request.method === "GET" && url.pathname === "/labels")
      return Response.json({
        title: t("menu.assignedAgent"),
        account: t("menu.assignedAccount"),
        import: t("menu.assignedImport"),
        revoked: t("menu.assignedRevoked"),
        offline: t("menu.assignedOffline"),
        prompt: t("menu.assignedPrompt"),
        send: t("menu.assignedSend"),
        pending: t("common.sending"),
        failed: t("menu.assignedFailed"),
        empty: t("menu.assignedEmpty"),
        retry: t("common.retry"),
        invite: t("menu.assignedInvite"),
        limit: t("menu.assignedLimit"),
      });
    if (url.pathname === "/invite" && request.method === "POST") {
      if (picking) return status(409);
      picking = true;
      try {
        const selected = await dialog.showOpenDialog(window, {
          title: t("menu.assignedImport"),
          properties: ["openFile"],
          filters: [{ name: "OpenBot", extensions: ["openbot-agent"] }],
        });
        const path = selected.filePaths[0];
        if (!path || selected.canceled) return status(204);
        if ((await stat(path)).size > 4096) return status(400);
        const next = invitation(await readFile(path, "utf8"));
        const confirm = await dialog.showMessageBox(window, {
          type: "question",
          message: t("menu.assignedConnect", { origin: next.origin }),
          buttons: [t("common.cancel"), t("common.continue")],
          defaultId: 0,
          cancelId: 0,
        });
        if (confirm.response !== 1) return status(204);
        if (await canSave) {
          const encrypted = await safeStorage.encryptStringAsync(JSON.stringify({ version: 1, ...next }));
          await Effect.runPromise(writeFileAtomically(saved, encrypted));
        }
        active = Promise.resolve(next);
        return status(200);
      } catch {
        return status(400);
      } finally {
        picking = false;
      }
    }
    if (url.pathname !== "/chat" || !["GET", "POST"].includes(request.method)) return status(404);
    const credentials = await active;
    if (!credentials) return status(428);
    try {
      const body = request.method === "POST" ? await request.text() : undefined;
      if (body && Buffer.byteLength(body) > 20000) return status(413);
      const remote = await fetch(credentials.origin + "/v1/assigned-agent", {
        method: request.method,
        redirect: "error",
        body,
        signal: AbortSignal.any([stopped.signal, AbortSignal.timeout(200000)]),
        headers: { authorization: "Bearer " + credentials.token, "content-type": "application/json" },
      });
      if (!remote.ok) return status(remote.status);
      const payload = await Effect.runPromise(
        readLimitedBody(remote, 16 * 1024 * 1024, () => new Error("Invalid response.")),
      );
      const result = JSON.parse(payload.toString("utf8"));
      if (credentials !== (await active)) return status(409);
      return Response.json(result);
    } catch {
      return status(503);
    }
  });
  window.once("closed", () => {
    stopped.abort();
    isolated.protocol.unhandle("https");
    current = null;
  });
  void window.loadURL(PAGE + "/");
}
