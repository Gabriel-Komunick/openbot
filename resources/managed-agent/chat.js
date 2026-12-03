const el = (selector) => document.querySelector(selector);
const labels = await fetch("/labels").then((response) => response.json());
const history = el("ol");
const input = el("textarea");
const send = el("#send");
const picker = el("#import");
const retry = el("#retry");
const state = el("#state");
document.title = labels.title;
el("h1").textContent = labels.title;
el("#account").textContent = labels.account;
picker.textContent = labels.import;
input.placeholder = labels.prompt;
input.setAttribute("aria-label", labels.prompt);
send.textContent = labels.send;
retry.textContent = labels.retry;
let sending = false;
let active = false;
let version = 0;
let poll;
let draft = null;

function line(text, kind) {
  const item = document.createElement("li");
  item.textContent = text;
  item.className = kind;
  history.append(item);
}

function errorFor(status) {
  if (status === 401) return labels.revoked;
  if (status === 428) return labels.invite;
  if (status === 429) return labels.limit;
  return labels.offline;
}

async function refresh() {
  clearTimeout(poll);
  const generation = ++version;
  retry.hidden = true;
  try {
    const response = await fetch("/chat");
    if (generation !== version) return;
    if (!response.ok) {
      active = false;
      history.replaceChildren();
      el("h1").textContent = labels.title;
      state.textContent = errorFor(response.status);
      retry.hidden = response.status === 428;
      return;
    }
    const result = await response.json();
    if (generation !== version) return;
    history.replaceChildren();
    el("h1").textContent = result.name;
    for (const turn of result.turns) {
      line(turn.question, "question");
      line(turn.status === "done" ? turn.answer : turn.status === "failed" ? labels.failed : labels.pending, "answer");
    }
    const waiting = result.turns.some((turn) => turn.status === "pending");
    active = !waiting;
    if (waiting) poll = setTimeout(() => void refresh(), 1800);
    if (draft && result.turns.some((turn) => turn.id === draft.id)) {
      if (input.value.trim() === draft.text) input.value = "";
      draft = null;
    }
    state.textContent = result.turns.length ? "" : labels.empty;
    el("main").scrollTop = el("main").scrollHeight;
  } catch {
    active = false;
    state.textContent = labels.offline;
    retry.hidden = false;
  } finally {
    send.disabled = sending || !active;
  }
}

picker.onclick = async () => {
  picker.disabled = true;
  try {
    const response = await fetch("/invite", { method: "POST" });
    if (response.status === 204) return;
    if (!response.ok) {
      state.textContent = labels.invite;
      return;
    }
    draft = null;
    input.value = "";
    await refresh();
  } finally {
    picker.disabled = false;
  }
};
retry.onclick = () => void refresh();
el("form").onsubmit = async (event) => {
  event.preventDefault();
  const text = input.value.trim();
  if (sending || !active || !text) return;
  if (draft?.text !== text) draft = { id: crypto.randomUUID(), text };
  sending = true;
  picker.disabled = true;
  send.disabled = true;
  state.textContent = labels.pending;
  let failure = null;
  try {
    const response = await fetch("/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(draft),
    });
    if (!response.ok) failure = errorFor(response.status);
  } catch {
    failure = labels.offline;
  } finally {
    sending = false;
    picker.disabled = false;
    await refresh();
    if (failure) state.textContent = failure;
  }
};
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    el("form").requestSubmit();
  }
});
await refresh();
