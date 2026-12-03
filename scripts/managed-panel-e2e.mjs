import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, dialog } from "electron";

async function main() {
  const root = await mkdtemp(join(tmpdir(), "openbot-admin-e2e-"));
  app.setPath("userData", root);
  app.disableHardwareAcceleration();
  app.on("window-all-closed", () => {});
  const resources = resolve(process.env.CLIENT_INSTALL ? join(process.env.CLIENT_INSTALL, "resources") : "resources");
  const load = (name) => import(pathToFileURL(join(resources, "managed-agent", name)).href);
  const { openInvitationAdmin, invitationAccountChanged, stopInvitationHost } = await load("admin-window.mjs");
  const { openStore, grant } = await load("host.mjs");
  const { InvitationHost } = await load("admin-host.mjs");
  let account = "owner";
  const agents = [{ id: "previous", name: "Existing agent", provider: "codex", enabled: true }];
  const options = {
    account: () => account,
    locale: "pt",
    agents: () => agents,
    models: () => [{ id: "model", name: "Model", provider: "claude" }],
    create: async (name, description, provider, model) => {
      assert.deepEqual(
        [name, description, provider, model],
        ["Atendimento", "Responda sobre horários.", "claude", "model"],
      );
      agents.push({ id: "new-agent", name, provider, enabled: false });
      return "new-agent";
    },
    enable: async (id) => {
      agents.find((agent) => agent.id === id).enabled = true;
    },
  };
  const legacy = join(root, "previous.openbot-agent");
  const legacyTwo = join(root, "previous-second.openbot-agent");
  const db = openStore(join(root, "managed-agent", "access.sqlite"));
  grant(db, "previous-client", "previous", "http://127.0.0.1:8787", legacy);
  grant(db, "previous-client-b", "previous", "http://127.0.0.1:8787", legacyTwo);
  db.close();
  const report = {};
  const server = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, "Bearer fixture");
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1/recipient-agents") res.end(JSON.stringify(agents.filter((agent) => agent.enabled)));
    else if (req.url === "/v1/agents/new-agent/recipient-reply") res.end(JSON.stringify({ answer: "Recebido" }));
    else res.writeHead(404).end();
  });
  const timeout = setTimeout(() => {
    console.error("Panel test timed out");
    app.exit(1);
  }, 150000);
  async function wait(read, label) {
    const until = Date.now() + 30000;
    while (Date.now() < until) {
      if (await read()) return;
      await delay(50);
    }
    throw Error("Timeout: " + label);
  }
  async function inspect(file, method = "GET") {
    const { origin, token } = JSON.parse(await readFile(file, "utf8"));
    return fetch(origin + "/v1/assigned-agent", {
      method,
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      ...(method === "POST"
        ? { body: JSON.stringify({ id: "11111111-1111-4111-8111-111111111111", text: "Olá" }) }
        : {}),
    });
  }
  try {
    await app.whenReady();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    await mkdir(join(root, "automation"));
    await writeFile(join(root, "automation", "url"), "http://127.0.0.1:" + server.address().port);
    await writeFile(join(root, "automation", "token"), "fixture");
    let destination = join(root, "new.openbot-agent");
    let cancelSave = false;
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
    dialog.showSaveDialog = async () => ({ canceled: cancelSave, filePath: destination });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [legacy, legacyTwo] });
    const probe = new InvitationHost({ profile: root, account: () => "other-user" });
    assert.deepEqual(probe.status("other-user").recipients, []);
    await assert.rejects(
      probe.revoke("other-user", "previous-client", async () => true),
      /startFirst/,
    );
    await assert.rejects(probe.start("other-user", "local", ""), /legacyProof/);
    const blocker = createServer();
    blocker.listen(8787, "127.0.0.1");
    await once(blocker, "listening");
    try {
      const { token } = JSON.parse(await readFile(legacy, "utf8"));
      await assert.rejects(probe.start("other-user", "local", "", [token]), /legacyProof/);
      const secondToken = JSON.parse(await readFile(legacyTwo, "utf8")).token;
      await assert.rejects(probe.start("other-user", "local", "", [token, secondToken]), /portInUse/);
      assert.equal(probe.status("other-user").bound, false);
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
      probe.db.close();
    }
    report.unclaimedUpgradeAndFailedStartProtected = true;
    openInvitationAdmin(options, resources);
    const window = BrowserWindow.getAllWindows()[0];
    window.hide();
    const evalJs = (expression) => window.webContents.executeJavaScript(expression);
    const ready = () =>
      evalJs('document.querySelector("#panel")?.inert === false && !document.querySelector("#panel").hidden');
    const invoke = async (expr, condition) => {
      await evalJs(expr);
      await wait(async () => (await ready()) && (await evalJs(condition)), condition);
    };
    await wait(ready, "signed-in panel");
    await invoke(
      'document.querySelector("#new").click(); document.querySelector("#name").value="Atendimento"; document.querySelector("#description").value="Responda sobre horários."; document.querySelector("#description").dispatchEvent(new Event("input",{bubbles:true})); document.querySelector("#create").click()',
      'document.querySelector("#agent").value === "new-agent"',
    );
    await invoke('document.querySelector("#enable").click()', 'document.querySelector("#enable").hidden');
    await invoke(
      'document.querySelector("#mode").value="local"; document.querySelector("#mode").dispatchEvent(new Event("change",{bubbles:true})); document.querySelector("#connect").click()',
      'document.querySelector("#origin").textContent === "http://127.0.0.1:8787"',
    );
    assert.equal((await inspect(legacy)).status, 200);
    assert.equal((await inspect(legacyTwo)).status, 200);
    report.previousInvitePreserved = true;
    await invoke(
      'document.querySelector("#recipient").value="cliente"; document.querySelector("#recipient").dispatchEvent(new Event("input",{bubbles:true})); document.querySelector("#save").click()',
      'document.querySelector("#feedback").textContent.includes("Convite salvo")',
    );
    assert.equal((await (await inspect(destination)).json()).name, "Atendimento");
    assert.equal((await inspect(destination, "POST")).status, 200);
    assert.equal((await (await inspect(destination)).json()).turns[0].answer, "Recebido");
    report.createSelectGrantChat = true;
    const first = destination;
    destination = join(root, "replacement.openbot-agent");
    cancelSave = true;
    await invoke('document.querySelector("#save").click()', 'document.querySelector("#feedback").textContent === ""');
    assert.equal((await inspect(first)).status, 200);
    cancelSave = false;
    await invoke(
      'document.querySelector("#agent").value="previous"; document.querySelector("#agent").dispatchEvent(new Event("change",{bubbles:true})); document.querySelector("#save").click()',
      'document.querySelector("#feedback").textContent.includes("Convite salvo")',
    );
    assert.equal((await inspect(first)).status, 401);
    assert.equal((await (await inspect(destination)).json()).name, "Existing agent");
    await invoke(
      'document.querySelector("#recipients li button").click()',
      'document.querySelector("#recipients").children.length === 2',
    );
    assert.equal((await inspect(destination)).status, 401);
    report.reissueCancelRevoke = true;
    account = null;
    invitationAccountChanged(account);
    await assert.rejects(inspect(legacy));
    account = "second-account";
    openInvitationAdmin(options, resources);
    const second = BrowserWindow.getAllWindows()[0];
    await wait(
      () =>
        second.webContents.executeJavaScript(
          'document.querySelector("#locked")?.textContent.includes("conta que iniciou")',
        ),
      "other account blocked",
    );
    report.signOutAndOwnerIsolation = true;
    account = "owner";
    openInvitationAdmin(options, resources);
    const returned = BrowserWindow.getAllWindows()[0];
    await wait(
      () => returned.webContents.executeJavaScript('Boolean(document.querySelector("#recipients li button"))'),
      "owner can return",
    );
    await returned.webContents.executeJavaScript('document.querySelector("#recipients li button").click()');
    await wait(
      () =>
        returned.webContents.executeJavaScript(
          'document.querySelector("#recipients").children.length === 1 && !document.querySelector("#panel").inert',
        ),
      "first previous client revoked",
    );
    await returned.webContents.executeJavaScript('document.querySelector("#recipients li button").click()');
    await wait(
      () => returned.webContents.executeJavaScript('document.querySelector("#release")?.hidden === false'),
      "owner can unlink",
    );
    await returned.webContents.executeJavaScript('document.querySelector("#release").click()');
    await wait(
      () => returned.webContents.executeJavaScript('document.querySelector("#release").hidden'),
      "owner unlinked",
    );
    account = "second-account";
    openInvitationAdmin(options, resources);
    const successor = BrowserWindow.getAllWindows()[0];
    await wait(
      () => successor.webContents.executeJavaScript('document.querySelector("#panel")?.hidden === false'),
      "next account can configure",
    );
    await successor.webContents.executeJavaScript(
      'document.querySelector("#mode").value="local"; document.querySelector("#mode").dispatchEvent(new Event("change",{bubbles:true})); document.querySelector("#connect").click()',
    );
    await wait(
      () =>
        successor.webContents.executeJavaScript(
          'document.querySelector("#origin").textContent === "http://127.0.0.1:8787"',
        ),
      "next owner hosts",
    );
    const verifier = openStore(join(root, "managed-agent", "access.sqlite"));
    assert.equal(verifier.prepare("SELECT account FROM panel_owner").get().account, "second-account");
    verifier.close();
    report.unlinkedProfileCanBeReused = true;
    const output = resolve(".openbot-build/managed-panel-e2e.json");
    await mkdir(resolve(".openbot-build"), { recursive: true });
    await writeFile(output, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report));
    app.exit(0);
  } catch (error) {
    console.error(error);
    app.exit(1);
  } finally {
    clearTimeout(timeout);
    stopInvitationHost();
    server.closeAllConnections();
    server.close();
  }
}
void main().catch((error) => {
  console.error(error);
  app.exit(1);
});
