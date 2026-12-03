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

async function connectTarget(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const { promise, resolve, reject } = Promise.withResolvers();
  ws.addEventListener("open", resolve, { once: true });
  ws.addEventListener("error", reject, { once: true });
  await promise;
  let serial = 0;
  const replies = new Map();
  ws.addEventListener("message", ({ data }) => {
    const reply = JSON.parse(data);
    replies.get(reply.id)?.(reply);
    replies.delete(reply.id);
  });
  return async expression => {
    const id = ++serial;
    const reply = new Promise(done => replies.set(id, done));
    ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true } }));
    const msg = await reply;
    if (msg.error || msg.result?.exceptionDetails) throw Error(JSON.stringify(msg.error ?? msg.result.exceptionDetails));
    return msg.result.result.value;
  };
}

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
  ], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let startup = "";
  const log = chunk => { startup = (startup + chunk).slice(-90000); };
  app.stderr.on("data", log);
  app.stdout.on("data", log);
  let targets = [];
  try {
    const port = await waitFor(async () => (await readFile(path.join(profile, "DevToolsActivePort"), "utf8").catch(() => "")).split(/\r?\n/)[0], "app startup", app);
    const page = async (prefix, label) => connectTarget(await waitFor(async () => {
      targets = await fetch("http://127.0.0.1:" + port + "/json/list").then(res => res.json());
      return targets.find(target => target.url.startsWith(prefix));
    }, label, app));
    const main = await page("openbot-app://app/index.html", "main window");
    console.log("Main application window loaded.");
    const assigned = `Array.from(document.querySelectorAll("button")).find(el => el.textContent.trim() === "Assigned agent" && el.checkVisibility({visibilityProperty:true}))`;
    const language = 'document.querySelector(".language-wheel-continue")';
    await waitFor(() => main(`Boolean(${language} || ${assigned})`), "language or login screen", app);
    await main(`${language}?.click()`);
    await waitFor(() => main(`Boolean(${assigned})`), "assigned agent button", app);
    if (await main('Array.from(document.querySelectorAll("button")).some(el => el.textContent.trim() === "Administrator panel")')) {
      await main('Array.from(document.querySelectorAll("button")).find(el => el.textContent.trim() === "Administrator panel").click()');
      const admin = await page("https://invitation-admin.invalid/", "administrator panel");
      await waitFor(() => admin('document.querySelector("#locked")?.textContent.includes("Sign in")'), "sign-in instruction", app);
      await admin('fetch("/start",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({mode:"local"})}).then(r=>document.body.dataset.gate=String(r.status));void 0');
      await waitFor(() => admin('document.body.dataset.gate === "403"'), "administrator sign-in gate", app);
      await admin('setTimeout(() => window.close(),0);void 0');
    } else if (process.env.EXPECT_ADMIN_PANEL === "1") throw Error("Missing administrator panel");
    await main(`(${assigned}).click()`);
    console.log("Opened the assigned agent from the login screen.");
    const guest = await page("https://assigned-agent.invalid/", "assigned agent window");
    await waitFor(() => guest('document.querySelector("#import")?.textContent === "Open invitation"'), "open invitation button", app);
    await guest('document.querySelector("#import").click()');
    console.log("Opened the native invitation picker.");
    await promisify(execFile)("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-File", path.join(__dirname, "test-invitation-dialogs.ps1"),
      "-ApplicationPid", String(app.pid), "-Invitation", invite,
    ], { windowsHide: true, timeout: 60000 });
    await waitFor(() => guest('document.querySelector("h1")?.textContent === "Test agent"'), "assigned agent name", app);
    await guest('document.querySelector("textarea").value = "Test from the installed client"; document.querySelector("#send").click()');
    await waitFor(() => guest('document.querySelector(".answer")?.textContent === "Installer verified"'), "reply", app);
    assert.equal(turns.length, 1);
    assert.equal(turns[0].question, "Test from the installed client");
    console.log("Installed application opened a real invitation and exchanged messages with the test host.");
  } catch (error) {
    for (const target of targets) {
      console.error(target.type, target.url);
      if (target.url.startsWith("openbot-app://app/index") || target.url.startsWith("https://assigned-agent.invalid/")) {
        const evaluate = await connectTarget(target);
        console.error(await evaluate('document.body?.innerText.slice(0, 1000)'));
      }
    }
    console.error(startup.replaceAll(token, "[test invitation]").split(/\r?\n/).filter(line => /window|renderer|startup|failed|error|crash/i.test(line)).slice(-70).join("\n"));
    throw error;
  } finally {
    if (app.exitCode === null) await promisify(execFile)("taskkill.exe", ["/pid", String(app.pid), "/t", "/f"]).catch(() => {});
    server.closeAllConnections();
    server.close();
  }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
