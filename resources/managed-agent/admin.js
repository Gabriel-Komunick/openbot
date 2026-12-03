import { adminText } from "./admin-text.mjs";
const el = (id) => document.getElementById(id);
let state,
  text = adminText.en,
  working = false,
  creating = false;
function feedback(message) {
  el("feedback").textContent = message;
}
function selectOptions(control, options, placeholder) {
  const previous = control.value;
  control.replaceChildren(...options.map(([value, name]) => new Option(name, value)));
  if (placeholder) control.prepend(new Option(placeholder, ""));
  if ([...control.options].some((item) => item.value === previous)) control.value = previous;
  else control.selectedIndex = 0;
}
function draw() {
  if (!state?.signedIn) return;
  const agent = state.agents.find((item) => item.id === el("agent").value);
  el("choose").setAttribute("aria-pressed", String(!creating));
  el("new").setAttribute("aria-pressed", String(creating));
  el("creation").hidden = !creating;
  el("selection").hidden = creating;
  el("enable").hidden = !agent || agent.enabled;
  el("empty").hidden = state.agents.length > 0;
  el("no-model").hidden = state.models.length > 0;
  el("create").disabled = !state.models.length || !el("name").value.trim() || !el("description").value.trim();
  const mode = el("mode").value;
  el("mode").disabled = Boolean(state.mode);
  el("domain-field").hidden = mode !== "domain" || Boolean(state.mode);
  el("help").textContent = text[mode + "Help"];
  el("status").textContent = state.origin ? text.online : text.offline;
  el("status").dataset.online = String(Boolean(state.origin));
  el("origin").hidden = !state.origin;
  el("origin").textContent = state.origin;
  el("connect").textContent = state.mode ? text.stop : text.start;
  el("connect").disabled = !state.mode && mode === "domain" && !el("domain").value.trim();
  el("save").disabled = creating || !agent?.enabled || !state.origin || !el("recipient").value.trim();
}
async function refresh() {
  const res = await fetch("/status");
  const next = await res.json();
  text = adminText[next.locale] ?? adminText.en;
  document.documentElement.lang = next.locale;
  document.title = text.title;
  for (const item of document.querySelectorAll("[data-text]")) item.textContent = text[item.dataset.text];
  for (const item of document.querySelectorAll("[data-label]"))
    item.setAttribute("aria-label", text[item.dataset.label]);
  state = next;
  el("panel").hidden = !state.signedIn;
  el("locked").hidden = Boolean(state.signedIn);
  el("close").hidden = Boolean(state.signedIn);
  if (!state.signedIn) {
    el("locked").textContent = state.error ? text.errors[state.error] : text.signIn;
    return;
  }
  el("recipient").placeholder = text.recipientHint;
  selectOptions(
    el("agent"),
    state.agents.map((item) => [item.id, item.name + " · " + item.provider]),
    text.noAgents,
  );
  selectOptions(
    el("model"),
    state.models.map((item) => [JSON.stringify([item.provider, item.id]), item.name + " · " + item.provider]),
  );
  el("mode").querySelector('[value="temporary"]').disabled = !state.temporaryAvailable;
  if (state.mode) el("mode").value = state.mode;
  else if (el("mode").value === "temporary" && !state.temporaryAvailable) el("mode").value = "domain";
  el("grants").hidden = !state.recipients.length;
  el("release").hidden = !state.bound || Boolean(state.mode) || Boolean(state.recipients.length);
  el("recipients").replaceChildren(
    ...state.recipients.map(({ recipient, agent }) => {
      const row = document.createElement("li");
      const name = state.agents.find((item) => item.id === agent)?.name ?? agent;
      row.append(document.createTextNode(recipient + " · " + name));
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = text.revoke;
      button.onclick = () =>
        action(async () => {
          await post("revoke", { recipient });
        });
      row.append(button);
      return row;
    }),
  );
  draw();
}
async function post(path, body) {
  const res = await fetch("/" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const result = await res.json();
  if (!res.ok) throw Error(text.errors[result.error] ?? text.errors.failed);
  return result;
}
async function action(run) {
  if (working) return;
  working = true;
  el("panel").inert = true;
  feedback(text.working);
  try {
    const result = await run();
    await refresh();
    if (result?.id) {
      creating = false;
      el("agent").value = result.id;
      draw();
    }
    feedback(result?.message ?? "");
  } catch (error) {
    feedback(error.message || text.errors.failed);
  } finally {
    working = false;
    el("panel").inert = false;
  }
}
el("close").onclick = () => window.close();
el("refresh").onclick = () => action(async () => {});
el("new").onclick = () => {
  creating = true;
  draw();
  el("name").focus();
};
el("choose").onclick = () => {
  creating = false;
  draw();
};
el("create").onclick = () =>
  action(async () => {
    const [provider, model] = JSON.parse(el("model").value);
    const { id } = await post("create", {
      name: el("name").value,
      description: el("description").value,
      provider,
      model,
    });
    el("name").value = "";
    el("description").value = "";
    return { id, message: text.created };
  });
el("enable").onclick = () => action(() => post("enable", { agent: el("agent").value }));
el("release").onclick = () => action(() => post("release", {}));
el("connect").onclick = () =>
  action(() =>
    state.mode
      ? post("stop", {})
      : post("start", { mode: el("mode").value, domain: el("domain").value.trim().replace(/\/$/, "") }),
  );
el("panel").oninput = draw;
el("panel").onchange = draw;
el("panel").onsubmit = (event) => {
  event.preventDefault();
  if (el("save").disabled) return;
  void action(async () => {
    const { saved } = await post("save", { agent: el("agent").value, recipient: el("recipient").value });
    return { message: saved ? text.saved : "" };
  });
};
window.addEventListener("focus", () => {
  if (!working) void refresh().catch(() => feedback(text.errors.failed));
});
setInterval(async () => {
  if (working || !state?.mode) return;
  try {
    const snapshot = await fetch("/status").then((response) => response.json());
    if (!working && (snapshot.origin !== state.origin || snapshot.signedIn !== state.signedIn)) await refresh();
  } catch {
    feedback(text.errors.failed);
  }
}, 5000);
await refresh().catch(() => feedback(text.errors.failed));
