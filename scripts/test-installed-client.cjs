// Smoke test against a disposable Windows profile and a loopback fixture.
const assert = require("node:assert/strict");
const { execFile, spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { mkdtemp, readFile, writeFile } = require("node:fs/promises");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { promisify } = require("node:util");
const { chromium } = require("playwright-core");

async function waitFor(get, label, app) {
  for (let n = 0; n < 240; n++) {
    if (app.exitCode !== null) throw new Error("Application exited: " + app.exitCode);
    const value = await get();
    if (value) return value;
    await delay(250);
  }
  throw new Error("Timed out waiting for " + label);
}

async function test() {
  const profile = await mkdtemp(path.join(tmpdir(), "openbot-client-smoke-"));
  const invite = path.join(profile, "sample.openbot-agent");
  const token = randomBytes(32).toString("base64url");
  const turns = [];
  const server = createServer(async (req, res) => {
    if (req.url !== "/v1/assigned-agent" || req.headers.authorization !== "Bearer " + token) {
      res.writeHead(401).end();
      return;
    }
    if (req.method === "POST") {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { id, text } = JSON.parse(body);
      turns.push({ id, question: text, answer: "Installer verified", status: "done" });
    }
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ name: "Test agent", turns }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  await writeFile(invite, JSON.stringify({ version: 1, origin, token }));
  const app = spawn(path.join(process.env.CLIENT_INSTALL, "OpenBot Cliente.exe"), [
    "--user-data-dir=" + profile, "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", "--lang=en-US",
  ], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
  let stderr = "";
  app.stderr.on("data", chunk => { stderr = (stderr + chunk).slice(-4000); });
  let browser;
  try {
    const port = await waitFor(async () => (await readFile(path.join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split(/\r?\n/)[0], "app startup", app);
    browser = await chromium.connectOverCDP("http://127.0.0.1:" + port);
    const pages = () => browser.contexts().flatMap(context => context.pages());
    const main = await waitFor(() => pages().find(page => page.url().startsWith("openbot-app://app/index.html")), "main window", app);
    console.log("Main application window loaded.");
    const enter = main.getByRole("button", { name: "Assigned agent", exact: true });
    const language = main.locator(".language-wheel-continue");
    await waitFor(async () => await enter.isVisible() || await language.isVisible(), "language or login screen", app);
    if (await language.isVisible()) await language.click();
    await enter.click({ timeout: 60000 });
    console.log("Opened the assigned agent from the login screen.");
    const guest = await waitFor(() => pages().find(page => page.url().startsWith("https://assigned-agent.invalid/")), "assigned agent window", app);
    await guest.getByRole("button", { name: "Open invitation" }).click();
    console.log("Opened the native invitation picker.");
    await promisify(execFile)("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-File", path.join(__dirname, "test-invitation-dialogs.ps1"),
      "-ApplicationPid", String(app.pid), "-Invitation", invite, "-Origin", origin,
    ], { windowsHide: true, timeout: 60000 });
    await guest.getByRole("heading", { name: "Test agent" }).waitFor();
    await guest.locator("textarea").fill("Test from the installed client");
    await guest.locator("#send").click();
    await guest.getByText("Installer verified", { exact: true }).waitFor();
    assert.equal(turns.length, 1);
    assert.equal(turns[0].question, "Test from the installed client");
    console.log("Installed application opened a real invitation and exchanged messages with the test host.");
  } catch (error) {
    for (const context of browser?.contexts() ?? []) {
      for (const page of context.pages()) {
        console.error(page.url(), (await page.locator("body").innerText({ timeout: 2000 }).catch(() => "")).slice(0, 900));
        for (const item of await page.pageErrors().catch(() => [])) console.error(item.message);
      }
    }
    console.error(stderr.replaceAll(token, "[test invitation]"));
    throw error;
  } finally {
    if (app.exitCode === null) await promisify(execFile)("taskkill.exe", ["/pid", String(app.pid), "/t", "/f"]).catch(() => {});
    await browser?.close().catch(() => {});
    server.closeAllConnections();
    server.close();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
