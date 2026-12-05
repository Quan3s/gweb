const $ = (id) => document.getElementById(id);

const STATUSES = ["valid", "2fa", "invalid", "not_found", "disabled", "locked", "blocked", "unknown"];

const state = {
  jobId: null,
  total: 0,
  done: 0,
  counts: {},
  startedAt: 0,
  timer: null,
  es: null,
};

const els = {
  accounts: $("accounts"),
  proxies: $("proxies"),
  headless: $("headless"),
  manual: $("manual"),
  manualWait: $("manualWait"),
  human: $("human"),
  screens: $("screens"),
  delayMin: $("delayMin"),
  delayMax: $("delayMax"),
  limit: $("limit"),
  startBtn: $("startBtn"),
  stopBtn: $("stopBtn"),
  statusPill: $("statusPill"),
  statusText: $("statusText"),
  accCount: $("accCount"),
  progressText: $("progressText"),
  progressBar: $("progressBar"),
  elapsed: $("elapsed"),
  chips: $("chips"),
  filter: $("filter"),
  rows: $("rows"),
  empty: $("empty"),
  downloads: $("downloads"),
  log: $("log"),
  note: $("note"),
};

/* ---------------------------------------------------------------- storage */

const STORE_KEY = "gweb.form.v1";

function saveForm() {
  const data = {
    accounts: els.accounts.value,
    proxies: els.proxies.value,
    headless: els.headless.checked,
    manual: els.manual.checked,
    manualWait: els.manualWait.value,
    human: els.human.checked,
    screens: els.screens.checked,
    delayMin: els.delayMin.value,
    delayMax: els.delayMax.value,
    limit: els.limit.value,
  };
  try { localStorage.setItem(STORE_KEY, JSON.stringify(data)); } catch (_) {}
}

function loadForm() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (typeof data.accounts === "string") els.accounts.value = data.accounts;
    if (typeof data.proxies === "string") els.proxies.value = data.proxies;
    els.headless.checked = !!data.headless;
    els.manual.checked = !!data.manual;
    if (data.manualWait) els.manualWait.value = data.manualWait;
    els.human.checked = !!data.human;
    els.screens.checked = !!data.screens;
    if (data.delayMin != null) els.delayMin.value = data.delayMin;
    if (data.delayMax != null) els.delayMax.value = data.delayMax;
    if (data.limit != null) els.limit.value = data.limit;
  } catch (_) {}
}

/* ---------------------------------------------------------------- helpers */

function accountCount() {
  return els.accounts.value.split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#")).length;
}

function setStatus(text, stateName) {
  els.statusText.textContent = text;
  els.statusPill.dataset.state = stateName;
}

function badgeClass(status) {
  return status === "2fa" ? "twofa" : status;
}

function fmtElapsed(seconds) {
  if (seconds < 60) return `${Math.floor(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}m ${s}s`;
}

function startTimer() {
  stopTimer();
  state.startedAt = Date.now();
  els.elapsed.textContent = "0s";
  state.timer = setInterval(() => {
    els.elapsed.textContent = fmtElapsed((Date.now() - state.startedAt) / 1000);
  }, 500);
}

function stopTimer() {
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
}

function addLog(message, kind = "") {
  els.log.classList.add("show");
  const line = document.createElement("div");
  if (kind) line.className = kind;
  const ts = new Date().toLocaleTimeString();
  line.textContent = `[${ts}] ${message}`;
  els.log.appendChild(line);
  while (els.log.childElementCount > 200) els.log.removeChild(els.log.firstChild);
  els.log.scrollTop = els.log.scrollHeight;
}

function resetUi(total) {
  state.total = total;
  state.done = 0;
  state.counts = {};
  STATUSES.forEach((s) => { state.counts[s] = 0; });
  els.rows.replaceChildren();
  els.downloads.replaceChildren();
  els.empty.style.display = total ? "none" : "grid";
  els.log.replaceChildren();
  els.log.classList.remove("show");
  els.progressBar.style.width = "0%";
  els.progressText.textContent = `0 / ${total}`;
  renderChips();
}

function renderChips() {
  els.chips.replaceChildren();
  STATUSES.forEach((status) => {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.dataset.status = status;
    const dot = document.createElement("span");
    dot.className = "dot";
    const label = document.createElement("span");
    label.textContent = status;
    const value = document.createElement("b");
    value.textContent = String(state.counts[status] || 0);
    chip.append(dot, label, value);
    els.chips.appendChild(chip);
  });
}

function addRow(result) {
  const tr = document.createElement("tr");
  tr.dataset.status = result.status;

  const idx = document.createElement("td");
  idx.className = "idx";
  idx.textContent = String(result.index ?? result.n ?? "");

  const email = document.createElement("td");
  email.className = "email";
  email.textContent = result.email;

  const status = document.createElement("td");
  const badge = document.createElement("span");
  badge.className = `badge ${badgeClass(result.status)}`;
  badge.textContent = result.status;
  status.appendChild(badge);

  const detail = document.createElement("td");
  detail.className = "detail";
  detail.textContent = result.detail || "";

  const time = document.createElement("td");
  time.className = "time";
  time.textContent = (result.ts || "").split("T").pop() || "";

  tr.append(idx, email, status, detail, time);
  els.rows.appendChild(tr);
  els.empty.style.display = "none";
  applyFilter();
}

function applyFilter() {
  const value = els.filter.value;
  for (const tr of els.rows.children) {
    tr.classList.toggle("hidden", value !== "all" && tr.dataset.status !== value);
  }
}

function renderDownloads(files, jobId) {
  els.downloads.replaceChildren();
  const order = ["report.csv", "summary.txt", "valid.txt", "valid_2fa.txt", "invalid.txt",
    "not_found.txt", "disabled.txt", "locked.txt", "blocked.txt", "unknown.txt"];
  const sorted = [...files].sort((a, b) => {
    const ia = order.indexOf(a.name);
    const ib = order.indexOf(b.name);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  for (const file of sorted) {
    if (file.name === "screens/") {
      const link = document.createElement("a");
      link.className = "dl";
      link.href = `/api/jobs/${jobId}/file/screens/`;
      link.textContent = `screens (${file.count})`;
      link.target = "_blank";
      els.downloads.appendChild(link);
      continue;
    }
    if (!order.includes(file.name)) continue;
    if (!["report.csv", "summary.txt"].includes(file.name) && file.size === 0) continue;
    const link = document.createElement("a");
    link.className = "dl";
    link.href = `/api/jobs/${jobId}/file/${encodeURIComponent(file.name)}`;
    link.textContent = file.name;
    const size = document.createElement("span");
    size.className = "size";
    size.textContent = file.size > 1024 ? `${(file.size / 1024).toFixed(1)}k` : `${file.size}b`;
    link.appendChild(size);
    els.downloads.appendChild(link);
  }
}

/* ---------------------------------------------------------------- job flow */

async function startJob() {
  const accounts = els.accounts.value.trim();
  if (!accounts) {
    addLog("accounts trống — paste acc trước", "err");
    return;
  }
  const count = accountCount();
  if (!count) {
    addLog("không parse được acc nào", "err");
    return;
  }

  saveForm();
  els.startBtn.disabled = true;
  els.stopBtn.disabled = false;
  setStatus("starting", "running");
  resetUi(count);
  startTimer();
  addLog(`starting job — ${count} accounts`);

  const payload = {
    accounts,
    proxies: els.proxies.value.trim(),
    headless: els.headless.checked,
    manual: els.manual.checked,
    manual_wait: Number(els.manualWait.value) || 120,
    human: els.human.checked,
    screens: els.screens.checked,
    delay_min: Number(els.delayMin.value) || 0,
    delay_max: Number(els.delayMax.value) || 0,
    limit: Number(els.limit.value) || 0,
  };

  let response;
  try {
    response = await fetch("/api/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    failJob(`không gọi được server: ${err.message}`);
    return;
  }

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    failJob(data.error || `server trả ${response.status}`);
    return;
  }

  state.jobId = data.id;
  addLog(`job ${data.id} — browser đang spawn`);
  if (data.total && data.total !== state.total) {
    state.total = data.total;
    els.progressText.textContent = `0 / ${data.total}`;
  }
  setStatus("running", "running");
  openEvents(data.id);
}

function openEvents(jobId) {
  if (state.es) state.es.close();
  const es = new EventSource(`/api/jobs/${jobId}/events`);
  state.es = es;

  es.onmessage = (event) => {
    let data;
    try { data = JSON.parse(event.data); } catch (_) { return; }
    handleEvent(data);
  };

  es.onerror = () => {
    if (state.es !== es) return;
    if (els.statusPill.dataset.state !== "running") return;
    addLog("mất kết nối SSE — thử reconnect", "err");
  };
}

function handleEvent(event) {
  if (event.type === "spawn") {
    addLog(`browser pid ${event.pid}`);
    return;
  }
  if (event.type === "notice") {
    addLog(event.message, "notice");
    return;
  }
  if (event.type === "stderr") {
    addLog(event.message, "err");
    return;
  }
  if (event.type === "error") {
    failJob(event.message || "job error");
    return;
  }
  if (event.type === "stopped") {
    stopTimer();
    setStatus("stopped", "stopped");
    addLog("job stopped");
    els.startBtn.disabled = false;
    els.stopBtn.disabled = true;
    if (state.es) { state.es.close(); state.es = null; }
    return;
  }
  if (event.type === "result") {
    state.done += 1;
    state.counts[event.status] = (state.counts[event.status] || 0) + 1;
    addRow(event);
    renderChips();
    const total = state.total || event.total || 0;
    els.progressText.textContent = `${state.done} / ${total}`;
    els.progressBar.style.width = total ? `${(state.done / total) * 100}%` : "0%";
    return;
  }
  if (event.type === "done") {
    state.counts = event.counts || state.counts;
    state.done = event.total || state.done;
    renderChips();
    const total = state.total || state.done;
    els.progressText.textContent = `${state.done} / ${total}`;
    els.progressBar.style.width = "100%";
    stopTimer();
    if (event.elapsed != null) els.elapsed.textContent = fmtElapsed(event.elapsed);
    setStatus("done", "done");
    addLog(`done — ${event.elapsed ?? "?"}s`);
    els.startBtn.disabled = false;
    els.stopBtn.disabled = true;
    if (state.es) { state.es.close(); state.es = null; }
    loadFiles(state.jobId);
  }
}

async function loadFiles(jobId) {
  if (!jobId) return;
  try {
    const response = await fetch(`/api/jobs/${jobId}/files`);
    const data = await response.json();
    renderDownloads(data.files || [], jobId);
  } catch (_) {}
}

function failJob(message) {
  stopTimer();
  setStatus("error", "error");
  addLog(message, "err");
  els.startBtn.disabled = false;
  els.stopBtn.disabled = true;
  if (state.es) { state.es.close(); state.es = null; }
}

async function stopJob() {
  if (!state.jobId) return;
  els.stopBtn.disabled = true;
  addLog("stopping job...");
  try {
    await fetch(`/api/jobs/${state.jobId}/stop`, { method: "POST" });
  } catch (err) {
    addLog(`stop failed: ${err.message}`, "err");
  }
  stopTimer();
  setStatus("stopped", "stopped");
  els.startBtn.disabled = false;
  if (state.es) { state.es.close(); state.es = null; }
}

/* ---------------------------------------------------------------- bind */

els.startBtn.addEventListener("click", startJob);
els.stopBtn.addEventListener("click", stopJob);
els.filter.addEventListener("change", applyFilter);

els.accounts.addEventListener("input", () => {
  els.accCount.textContent = `${accountCount()} dòng`;
  saveForm();
});
[els.proxies, els.manualWait, els.delayMin, els.delayMax, els.limit].forEach((el) => {
  el.addEventListener("input", saveForm);
});
[els.headless, els.manual, els.human, els.screens].forEach((el) => {
  el.addEventListener("change", saveForm);
});

els.manual.addEventListener("change", () => {
  els.manualWait.disabled = !els.manual.checked;
});
els.manualWait.disabled = !els.manual.checked;

loadForm();
els.accCount.textContent = `${accountCount()} dòng`;
renderChips();
