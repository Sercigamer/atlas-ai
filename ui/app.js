"use strict";
const $ = s => document.querySelector(s);
const esc = Markdown.esc;
const words = t => (t.trim().match(/\S+/g) || []).length;
const store = {
  get(k, d){ try { const v = localStorage.getItem("hz2." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v){ try { localStorage.setItem("hz2." + k, JSON.stringify(v)); return true; } catch { return false; } },
};
const icon = (id, cls = "i") => `<svg class="${cls}"><use href="#i-${id}"/></svg>`;
const errText = e => (e && e.message) || String(e);

/* ---------- Server-API ---------- */
async function api(path, body, opts = {}){
  const r = await fetch("/api/" + path, {method: body ? "POST" : "GET", signal: opts.signal,
    headers: {"x-atlas": "1", ...(body ? {"Content-Type": "application/json"} : {})}, body: body ? JSON.stringify(body) : undefined});
  if (opts.stream) return r;
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || `Fehler ${r.status}`);
  return j;
}
setInterval(() => api("ping", {}).catch(() => {}), 30000);

/* ---------- Zustand ---------- */
const state = {
  models: [], model: store.get("model", null), ollamaOk: false, cfg: null,
  web: store.get("web", false), vault: store.get("vault", true), think: store.get("think", false),
  pc: store.get("pc", false), perm: store.get("perm", "ask"),
  chatId: null, busy: false, abort: null, images: [], mode: "chat", style: store.get("style", "natural"),
};
const chats = () => store.get("chats", []);
function saveChat(c){
  // Bilder nicht dauerhaft speichern (Speicher im Browser ist klein)
  const slim = {...c, messages: c.messages.map(m => m.images ? {...m, images: undefined, hadImages: m.images.length} : m)};
  const all = chats().filter(x => x.id !== c.id); all.unshift(slim);
  while (!store.set("chats", all.slice(0, 200)) && all.length > 5) all.pop(); // bei vollem Speicher alte Chats verwerfen
}
const curChat = () => state.live && state.live.id === state.chatId ? state.live : chats().find(c => c.id === state.chatId);

/* ---------- Modelle ---------- */
const MODEL_INFO = [
  [/qwen4/i, "Am stärksten · Werkzeuge, Bilder, Nachdenken"],
  [/gemma4/i, "Gut und schnell · natürliches Deutsch"],
  [/qwen3\.8/i, "Sehr menschlich, langsam"],
  [/qwen3:8b/i, "Am schnellsten"],
];
const infoFor = id => (MODEL_INFO.find(([re]) => re.test(id)) || [0, ""])[1];
const curModel = () => state.models.find(m => m.id === state.model);

async function loadModels(){
  try {
    const r = await api("models");
    state.models = r.models; state.ollamaOk = r.ollamaOk;
    if (!state.models.find(m => m.id === state.model)) {
      const pick = state.models.find(m => /qwen4/i.test(m.id)) || state.models.find(m => /gemma4/i.test(m.id)) || state.models[0];
      state.model = pick && pick.id;
    }
    renderModelMenu(); updateStatus();
    if (!r.ollamaOk) setTimeout(loadModels, 5000);
  } catch (e) {
    $("#dot").className = "dot err"; $("#statusTxt").textContent = "Server nicht erreichbar"; setTimeout(loadModels, 4000);
  }
}
function renderModelMenu(){
  const m = curModel();
  $("#modelName").textContent = m ? m.label : "Kein Modell";
  $("#modelMenu").innerHTML = state.models.map(x => `<button data-id="${esc(x.id)}" class="${x.id === state.model ? "on" : ""}">
      <span><span class="name">${esc(x.label)}</span><br><span class="desc">${esc(infoFor(x.id) || x.id)}</span></span>
      <span class="check">${icon("check")}</span></button>`).join("") || `<div class="desc" style="padding:10px">Keine lokalen Modelle gefunden. Läuft Ollama?</div>`;
}
$("#modelBtn").onclick = e => { e.stopPropagation(); $("#modelMenu").classList.toggle("open"); };
$("#modelMenu").onclick = e => {
  const b = e.target.closest("button[data-id]"); if (!b) return;
  state.model = b.dataset.id; store.set("model", state.model);
  $("#modelMenu").classList.remove("open"); renderModelMenu(); updateStatus();
};
document.addEventListener("click", e => { if (!e.target.closest(".modelsel")) $("#modelMenu").classList.remove("open"); });

function updateStatus(){
  const ok = state.ollamaOk;
  let txt = ok ? "Ollama verbunden · alles lokal" : "Ollama läuft nicht – Ollama-App öffnen";
  if (state.cfg && state.web && !state.cfg.search.provider) txt += " · Websuche nicht eingerichtet";
  $("#dot").className = "dot " + (ok ? "ok" : "err"); $("#statusTxt").textContent = txt;
}

/* ---------- Schalter ---------- */
function syncToggles(){
  $("#tWeb").classList.toggle("on", state.web);
  $("#tVault").classList.toggle("on", state.vault);
  $("#tThink").classList.toggle("on", state.think);
  $("#tPc").classList.toggle("on", state.pc);
  $("#permSel").hidden = !state.pc;
  $("#permName").textContent = PERM_NAME[state.perm];
  $("#permBtn").classList.toggle("on", state.pc);
  $("#permBtn").classList.toggle("pcwarn", state.perm === "full");
  document.querySelectorAll("#permMenu button").forEach(b => b.classList.toggle("on", b.dataset.perm === state.perm));
  updateStatus();
}
const PERM_NAME = {ask: "Fragen", auto: "Auto", full: "Alles erlauben"};
$("#permBtn").onclick = e => { e.stopPropagation(); $("#permMenu").classList.toggle("open"); };
$("#permMenu").onclick = e => {
  const b = e.target.closest("[data-perm]"); if (!b) return;
  if (b.dataset.perm === "full" && state.perm !== "full" && !confirm("„Alles erlauben“: Atlas führt dann Befehle und Dateiänderungen ohne Rückfrage aus, auch Löschen. Wirklich?")) return;
  state.perm = b.dataset.perm; store.set("perm", state.perm); $("#permMenu").classList.remove("open"); syncToggles();
};
document.addEventListener("click", e => { if (!e.target.closest(".permsel")) $("#permMenu").classList.remove("open"); });
for (const [id, key] of [["#tWeb", "web"], ["#tVault", "vault"], ["#tThink", "think"], ["#tPc", "pc"]])
  $(id).onclick = () => {
    state[key] = !state[key]; store.set(key, state[key]); syncToggles();
    if (key === "web" && state.web && state.cfg && !state.cfg.search.provider) openSettings();
  };

/* ---------- Seitenleiste / Verlauf ---------- */
function group(ts){
  const d = new Date(ts), now = new Date();
  const days = Math.floor((new Date(now.toDateString()) - new Date(d.toDateString())) / 864e5);
  return days <= 0 ? "Heute" : days === 1 ? "Gestern" : days < 7 ? "Letzte 7 Tage" : days < 30 ? "Letzte 30 Tage" : "Älter";
}
function renderHist(){
  const f = $("#chatFilter").value.trim().toLowerCase();
  const list = chats().filter(c => !f || c.title.toLowerCase().includes(f) || c.messages.some(m => (m.content || "").toLowerCase().includes(f)));
  let html = "", last = "";
  for (const c of list) {
    const g = group(c.updated || c.id);
    if (g !== last) { html += `<h4>${g}</h4>`; last = g; }
    html += `<div class="item ${c.id === state.chatId && state.mode === "chat" ? "on" : ""}"><button class="t" data-id="${c.id}">${esc(c.title)}</button><button class="x" data-del="${c.id}" title="Löschen">×</button></div>`;
  }
  $("#hist").innerHTML = html || `<div class="note" style="padding:8px 10px">${f ? "Nichts gefunden." : "Noch keine Chats."}</div>`;
  $("#navHuman").classList.toggle("on", state.mode === "human");
}
$("#chatFilter").oninput = renderHist;
$("#hist").onclick = e => {
  const del = e.target.closest("[data-del]");
  if (del) {
    const id = +del.dataset.del;
    if (!confirm("Diesen Chat löschen?")) return;
    store.set("chats", chats().filter(c => c.id !== id));
    if (state.chatId === id) { state.chatId = null; renderChat(); }
    return renderHist();
  }
  const b = e.target.closest("[data-id]"); if (!b || state.busy) return;
  state.chatId = +b.dataset.id; setMode("chat"); renderChat(); stickBottom(true);
};
$("#newChat").onclick = () => { if (state.busy) return; state.chatId = null; setMode("chat"); renderChat(); $("#input").focus(); };
$("#navHuman").onclick = () => setMode("human");
$("#sideClose").onclick = () => { $("#side").classList.add("closed"); $("#sideOpen").hidden = false; };
$("#sideOpen").onclick = () => { $("#side").classList.remove("closed"); $("#sideOpen").hidden = true; };
function setMode(m){
  state.mode = m;
  $("#chatView").hidden = m !== "chat"; $("#humanView").hidden = m !== "human";
  renderHist();
}

/* ---------- Chat anzeigen ---------- */
const TOOL_LABEL = {
  web_search: a => ["globe", "Websuche", a.query],
  fetch_page: a => ["doc", "Seite gelesen", a.url],
  vault_search: a => ["book", "Vault durchsucht", a.query],
  vault_list: () => ["book", "Vault-Notizen aufgelistet", ""],
  vault_read: a => ["book", "Notiz gelesen", a.path],
  vault_create_note: a => ["pen", "Neue Notiz angelegt", a.path],
  vault_append: a => ["pen", "An Notiz angehängt", a.path],
  pc_list: a => ["folder", "Ordner angesehen", a.path || "Arbeitsordner"],
  pc_read: a => ["doc", "Datei gelesen", a.path],
  pc_write: a => ["pen", "Datei geschrieben", a.path],
  pc_edit: a => ["pen", "Datei geändert", a.path],
  pc_run: a => ["term", "Befehl", a.command],
};
const ASK_TITLE = {pc_write: "Atlas möchte eine Datei schreiben", pc_edit: "Atlas möchte eine Datei ändern", pc_run: "Atlas möchte einen Befehl ausführen",
  pc_read: "Atlas möchte eine Datei lesen", pc_list: "Atlas möchte einen Ordner ansehen"};
function askHtml(s){
  const a = s.args || {}; let what = "";
  if (s.name === "pc_run") what = `<pre>${esc(a.command || "")}</pre>${a.cwd ? `<div class="why">in ${esc(a.cwd)}</div>` : ""}`;
  else if (s.name === "pc_write") what = `<div><b>${esc(a.path || "")}</b></div><pre>${esc(String(a.content || "").slice(0, 3000))}${String(a.content || "").length > 3000 ? "\n…" : ""}</pre>`;
  else if (s.name === "pc_edit") what = `<div><b>${esc(a.path || "")}</b></div><pre>− ${esc(String(a.old_text || "").slice(0, 1500))}</pre><pre>+ ${esc(String(a.new_text || "").slice(0, 1500))}</pre>`;
  else if (a.path) what = `<div><b>${esc(a.path)}</b></div>`;
  else what = `<pre>${esc(JSON.stringify(a, null, 2).slice(0, 2000))}</pre>`;
  const title = ASK_TITLE[s.name] || `Atlas möchte die Erweiterung „${esc(s.name)}“ benutzen`;
  return `<div class="ask"><div class="head">${icon("shield")}${title}</div>${s.ask.reason ? `<div class="why">${esc(s.ask.reason)}</div>` : ""}${what}
    <div class="btns"><button class="yes" data-pa="allow" data-pid="${s.id}">Erlauben</button>
    ${s.ask.alwaysKey ? `<button data-pa="always" data-pid="${s.id}">Immer erlauben: ${esc(s.ask.alwaysLabel || "")} (dieser Chat)</button>` : ""}
    <button data-pa="deny" data-pid="${s.id}">Ablehnen</button>
    <input data-note="${s.id}" placeholder="Stattdessen sagen … (optional)"></div></div>`;
}
function stepHtml(s){
  const [ic, label, q] = (TOOL_LABEL[s.name] || (() => ["doc", s.name, ""]))(s.args || {});
  let body = "";
  if (s.error) body = `<div class="err">${esc(s.error)}</div>`;
  else if (s.data == null) body = "";
  else if (s.name === "web_search") body = `<ol>${s.data.map(r => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a><br>${esc(r.snippet || "")}</li>`).join("")}</ol>`;
  else if (s.name === "vault_search") body = s.data.length ? `<ul>${s.data.map(r => `<li><b>${esc(r.path)}</b><br>${esc(r.snippet)}</li>`).join("")}</ul>` : "Keine Treffer.";
  else if (s.name === "vault_list") body = `${s.data.length} Notizen: ${esc(s.data.join(", "))}`;
  else if (s.name === "fetch_page") body = `<b>${esc(s.data.title || s.data.url)}</b><br>${esc(s.data.text.slice(0, 600))} …`;
  else if (s.name === "vault_read") body = `<pre style="white-space:pre-wrap;margin:0">${esc(s.data.text.slice(0, 1500))}${s.data.text.length > 1500 ? " …" : ""}</pre>`;
  else if (s.name === "pc_run") body = `<div class="why">Exit-Code ${esc(String(s.data.exitCode))}${s.data.timedOut ? " · Zeit abgelaufen" : ""} · ${esc(s.data.cwd || "")}</div><pre class="out">${esc(s.data.output || "")}</pre>`;
  else if (s.name === "pc_read") body = `<pre class="out">${esc(s.data.text.slice(0, 3000))}${s.data.text.length > 3000 ? " …" : ""}</pre>`;
  else if (s.name === "pc_list") body = `<b>${esc(s.data.path)}</b><br>${esc(s.data.items.map(x => x.type === "ordner" ? x.name + "/" : x.name).join(", "))}`;
  else if (s.name === "pc_write" || s.name === "pc_edit") body = `<div>${s.data.created ? "Neu angelegt" : "Gespeichert"}: <b>${esc(s.data.path)}</b></div>`;
  else if (s.ext || !TOOL_LABEL[s.name]) body = `<pre class="out">${esc((typeof s.data === "string" ? s.data : JSON.stringify(s.data, null, 2)).slice(0, 3000))}</pre>`;
  else if (s.write) body = `<div>Gespeichert in deinem Vault: <b>${esc(s.data.path)}</b></div><pre style="white-space:pre-wrap">${esc(String(s.args.content || s.args.text || "").slice(0, 2000))}</pre>`;
  const cls = ["step", s.write ? "write" : "", s.error ? "err" : "", s.denied ? "denied" : ""].join(" ");
  const state_ = s.pending ? `<span class="spin"></span>` : icon(s.ext ? "puzzle" : ic);
  if (s.ask) return askHtml(s);
  if (s.ext && !TOOL_LABEL[s.name]) return `<details class="${cls}"><summary>${state_}<b>Erweiterung ${esc(s.name)}</b><span class="q">${esc(JSON.stringify(s.args || {}).slice(0, 120))}</span></summary><div class="body">${body}</div></details>`;
  return `<details class="${cls}"><summary>${state_}<b>${label}</b><span class="q">${esc(q || "")}</span></summary><div class="body">${body}</div></details>`;
}
function sourcesOf(m){
  const seen = new Set(), out = [];
  for (const s of m.steps || []) {
    if (s.name === "fetch_page" && s.data) { if (!seen.has(s.data.url)) { seen.add(s.data.url); out.push({url: s.data.url, title: s.data.title || new URL(s.data.url).hostname}); } }
    if (s.name === "vault_read" && s.data) out.push({vault: s.data.path});
  }
  return out;
}
function drawChat(c, live){
  c = c || curChat();
  const has = c && c.messages.length;
  $("#hero").style.display = has ? "none" : "";
  if (!has) { $("#log").innerHTML = ""; return; }
  $("#log").innerHTML = c.messages.map((m, i) => {
    if (m.role === "user") {
      const imgs = m.images && m.images.length ? `<div class="imgs">${m.images.map(b => `<img src="data:image/*;base64,${b}" alt="">`).join("")}</div>`
        : m.hadImages ? `<div class="note">(${m.hadImages} Bild${m.hadImages > 1 ? "er" : ""})</div>` : "";
      return `<div class="u">${imgs}${esc(m.content)}</div>`;
    }
    const isLive = live === i;
    let h = `<div class="a" data-i="${i}">`;
    if (m.thinking) h += `<div class="steps"><details class="step think" ${isLive && !m.content ? "open" : ""}><summary>${isLive && !m.content ? '<span class="spin"></span>' : icon("bulb")}<b>${isLive && !m.content ? "Denkt nach …" : "Gedanken"}</b><span class="q"></span></summary><div class="body">${esc(m.thinking)}</div></details></div>`;
    if (m.notices && m.notices.length) h += m.notices.map(n => `<div class="notice">${esc(n)}</div>`).join("");
    if (m.steps && m.steps.length) h += `<div class="steps">${m.steps.map(stepHtml).join("")}</div>`;
    if (m.humanized && !m.showOrig) h += `<div class="badge">${icon("wave")} Humanisiert</div>`;
    if (m.progress) h += `<div class="prog"><div class="spin"></div><span>${esc(m.progress.text)}</span><div class="bar"><i data-w="${m.progress.pct}"></i></div></div>`;
    const text = m.showOrig && m.original ? m.original : m.content;
    if (text || isLive) h += `<div class="md ${isLive && !m.progress ? "cursor" : ""}">${Markdown.render(text || "")}</div>`;
    else if (isLive) h += `<div class="prog"><div class="spin"></div><span>Antwort kommt …</span></div>`;
    if (m.error) h += `<div class="note err">${esc(m.error)}</div>`;
    const src = sourcesOf(m);
    if (!isLive && src.length) h += `<div class="sources">${src.map(s => s.vault ? `<a title="Aus deinem Vault">${icon("book")} ${esc(s.vault)}</a>` : `<a href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.url)}">${esc(s.title)}</a>`).join("")}</div>`;
    if (!isLive && !m.progress && text) {
      h += `<div class="tools">
        <button data-act="copy" data-i="${i}">${icon("copy")}Kopieren</button>
        <button data-act="human" data-i="${i}">${icon("wave")}${m.humanized ? "Nochmal humanisieren" : "Humanisieren"}</button>
        ${m.original ? `<button data-act="orig" data-i="${i}">${icon("eye")}${m.showOrig ? "Humanisiert zeigen" : "Original zeigen"}</button>` : ""}
        ${i === c.messages.length - 1 && !m.slash ? `<button data-act="regen" data-i="${i}">${icon("redo")}Neu</button>` : ""}
        ${m.stats ? `<span class="meta">${esc(m.stats)}</span>` : ""}
      </div>`;
      if (m.humanized && !m.showOrig) h += scoreHtml(m.humanized);
    }
    return h + "</div>";
  }).join("");
  applyStyles($("#log"));
}
let pend = null, pendTimer = 0;
function renderSoon(c, live){
  const first = !pend; pend = [c, live];
  if (first) pendTimer = setTimeout(() => { const [pc, pl] = pend; pend = null; keepOpen(() => drawChat(pc, pl)); stickBottom(); }, 50);
}
function renderChat(c, live){ clearTimeout(pendTimer); pend = null; keepOpen(() => drawChat(c, live)); }
/** Aufgeklappte Schritte beim Neuzeichnen offen lassen */
function keepOpen(draw){
  const open = [...document.querySelectorAll("#log details[open]")].map(d => d.closest(".a").dataset.i + "/" + [...d.parentNode.children].indexOf(d) + "/" + d.className);
  draw();
  for (const key of open) {
    const [i, idx, cls] = key.split("/");
    const a = document.querySelector(`#log .a[data-i="${i}"]`); if (!a) continue;
    const d = [...a.querySelectorAll("details")].find(x => x.className === cls && [...x.parentNode.children].indexOf(x) === +idx);
    if (d) d.open = true;
  }
}
let stick = true;
$("#chatScroll").onscroll = e => { const el = e.target; stick = el.scrollHeight - el.scrollTop - el.clientHeight < 90; };
function stickBottom(force){ const el = $("#chatScroll"); if (stick || force) el.scrollTop = el.scrollHeight; }

/* ---------- Erlaubnis ---------- */
let titleTimer = 0;
function waiting(on){
  clearInterval(titleTimer); document.title = state.cfg ? state.cfg.design.name : "Atlas";
  if (on) { let f = false; titleTimer = setInterval(() => { f = !f; document.title = f ? "⚠ Wartet auf Erlaubnis" : (state.cfg ? state.cfg.design.name : "Atlas"); }, 900); }
}
async function answerPermission(id, decision){
  const note = (document.querySelector(`[data-note="${id}"]`) || {}).value || "";
  document.querySelectorAll(`[data-pid="${id}"]`).forEach(b => b.disabled = true);
  try { await api("permission", {id, decision, note}); } catch (e) { alert("Antwort ging nicht durch: " + errText(e)); }
}
$("#log").addEventListener("keydown", e => {
  const n = e.target.closest("[data-note]");
  if (n && e.key === "Enter") { e.preventDefault(); answerPermission(n.dataset.note, "deny"); }
});

$("#log").onclick = async e => {
  const pa = e.target.closest("[data-pa]");
  if (pa) return answerPermission(pa.dataset.pid, pa.dataset.pa);
  const cp = e.target.closest("[data-copy]");
  if (cp) { await navigator.clipboard.writeText(cp.closest(".codebox").querySelector("code").innerText); cp.textContent = "Kopiert"; setTimeout(() => cp.textContent = "Kopieren", 1200); return; }
  const b = e.target.closest("button[data-act]"); if (!b) return;
  const c = curChat(), i = +b.dataset.i, m = c.messages[i];
  if (b.dataset.act === "copy") { await navigator.clipboard.writeText(m.showOrig ? m.original : m.content); b.lastChild.textContent = "Kopiert"; setTimeout(() => renderChat(c), 1200); }
  else if (b.dataset.act === "orig") { m.showOrig = !m.showOrig; saveChat(c); renderChat(c); }
  else if (state.busy) return;
  else if (b.dataset.act === "human") { setBusy(true); await humanizeMsg(c, i); setBusy(false); }
  else if (b.dataset.act === "regen") { c.messages.splice(i, 1); setBusy(true); await answer(c); setBusy(false); }
};

/* ---------- Senden ---------- */
function setBusy(b){
  state.busy = b;
  const s = $("#sendBtn");
  s.innerHTML = icon(b ? "stop" : "up"); s.title = b ? "Stopp" : "Senden";
  s.disabled = !b && !$("#input").value.trim() && !state.images.length;
}
$("#input").oninput = () => {
  const t = $("#input"); t.style.height = "auto"; t.style.height = Math.min(t.scrollHeight, 240) + "px";
  if (!state.busy) $("#sendBtn").disabled = !t.value.trim() && !state.images.length;
};
$("#input").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!state.busy) send(); } };
$("#sendBtn").onclick = () => state.busy ? state.abort && state.abort.abort() : send();

async function answer(c){
  const i = c.messages.push({role: "assistant", content: "", thinking: "", steps: []}) - 1;
  const m = c.messages[i];
  state.live = c;
  renderSoon(c, i);
  const history = c.messages.slice(0, i).map(x => ({role: x.role, content: x.role === "assistant" ? (x.original || x.content || "") : x.content,
    ...(x.images && x.images.length ? {images: x.images} : {})}));
  const ac = new AbortController(); state.abort = ac;
  const t0 = Date.now(); let stats = null;
  try {
    const r = await api("chat", {model: state.model, messages: history, web: state.web, vault: state.vault, think: state.think,
      pc: state.pc, perm: state.perm, always: c.always || []}, {stream: true, signal: ac.signal});
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
    for (;;) {
      const {value, done} = await reader.read(); if (done) break;
      buf += dec.decode(value, {stream: true});
      let k; while ((k = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, k); buf = buf.slice(k + 1); if (!line.trim()) continue;
        const ev = JSON.parse(line);
        if (ev.type === "token") m.content += ev.text;
        else if (ev.type === "thinking") m.thinking += ev.text;
        else if (ev.type === "tool_call") m.steps.push({id: ev.id, name: ev.name, args: ev.args, write: ev.write, ext: ev.ext, pending: true});
        else if (ev.type === "permission") { const st = m.steps.find(s => s.id === ev.id); if (st) st.ask = ev; waiting(true); renderChat(c, i); stickBottom(true); continue; }
        else if (ev.type === "permission_done") {
          const st = m.steps.find(s => s.id === ev.id);
          if (st) { st.ask = null; if (ev.decision === "deny") st.denied = true; }
          if (ev.alwaysKey) { c.always = [...new Set([...(c.always || []), ev.alwaysKey])]; }
          waiting(false);
        }
        else if (ev.type === "notice") (m.notices = m.notices || []).push(ev.text);
        else if (ev.type === "tool_result") Object.assign(m.steps.find(s => s.id === ev.id) || {}, {pending: false, data: ev.data, error: ev.error});
        else if (ev.type === "stats" && ev.evalCount) stats = ev;
        else if (ev.type === "error") m.error = "Fehler: " + ev.message;
        renderSoon(c, i);
      }
    }
  } catch (e) {
    if (ac.signal.aborted) m.error = m.content ? "" : "Abgebrochen.";
    else m.error = "Fehler: " + errText(e);
  }
  for (const s of m.steps) { s.pending = false; s.ask = null; }
  waiting(false);
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  m.stats = stats && stats.evalMs ? `${secs} s · ${(stats.evalCount / (stats.evalMs / 1000)).toFixed(1)} Tokens/s` : `${secs} s`;
  m.model = state.model; c.updated = Date.now();
  state.live = null; state.abort = null;
  saveChat(c); renderChat(c); stickBottom(); renderHist();
}

async function send(){
  const raw = $("#input").value.trim();
  if ((!raw && !state.images.length) || state.busy) return;
  if (!state.model) { alert("Kein Modell gefunden. Läuft Ollama?"); return; }
  let c = curChat();
  if (!c) { c = {id: Date.now(), title: (raw.replace(/^\/h(umanize)?\s*/, "") || "Bild").slice(0, 60), messages: [], updated: Date.now()}; state.chatId = c.id; }
  $("#input").value = ""; $("#input").style.height = ""; stick = true;
  const images = state.images; state.images = []; drawAttach();
  setBusy(true);
  const slash = raw.match(/^\/h(?:umanize)?(?:\s+([\s\S]*))?$/i);
  if (slash) {
    let text = (slash[1] || "").trim();
    if (!text) { const last = [...c.messages].reverse().find(m => m.role === "assistant" && m.content); text = last ? (last.original || last.content) : ""; }
    c.messages.push({role: "user", content: raw});
    if (!text) c.messages.push({role: "assistant", content: "", slash: true, error: "Nach /humanize den Text schreiben, z. B. /humanize Mein Text …"});
    else { const i = c.messages.push({role: "assistant", content: text, slash: true}) - 1; state.live = c; await humanizeMsg(c, i); }
    state.live = null;
  } else {
    c.messages.push({role: "user", content: raw, ...(images.length ? {images} : {})});
    saveChat(c); renderHist();
    await answer(c);
  }
  saveChat(c); renderHist(); renderChat(c); stickBottom(true);
  setBusy(false); $("#input").focus();
}

/* ---------- Bilder anhängen ---------- */
function drawAttach(){
  $("#attach").innerHTML = state.images.map((b, i) => `<div class="th"><img src="data:image/*;base64,${b}" alt=""><button data-rm="${i}" title="Entfernen">×</button></div>`).join("");
  $("#input").oninput();
}
$("#attach").onclick = e => { const b = e.target.closest("[data-rm]"); if (b) { state.images.splice(+b.dataset.rm, 1); drawAttach(); } };
$("#attachBtn").onclick = () => $("#fileIn").click();
async function addFiles(files){
  for (const f of files) {
    if (!f.type.startsWith("image/")) continue;
    const b64 = await new Promise(res => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.readAsDataURL(f); });
    state.images.push(b64);
  }
  drawAttach();
}
$("#fileIn").onchange = e => { addFiles(e.target.files); e.target.value = ""; };
$("#input").addEventListener("paste", e => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
document.addEventListener("dragover", e => e.preventDefault());
document.addEventListener("drop", e => { e.preventDefault(); if (state.mode === "chat") addFiles([...e.dataTransfer.files]); });

/* ---------- Vorschläge ---------- */
document.querySelectorAll(".sugg button").forEach(b => b.onclick = () => {
  if (b.dataset.web && !state.web) { state.web = true; store.set("web", true); syncToggles(); }
  if (/Vault/.test(b.textContent) && !state.vault) { state.vault = true; store.set("vault", true); syncToggles(); }
  $("#input").value = b.dataset.p; $("#input").oninput(); $("#input").focus();
  if (!b.dataset.p.startsWith("/")) send();
});

/* ---------- Humanizer (Kern in core.js) ---------- */
const hz = {generate: async (model, prompt, temperature) => (await api("generate", {model, prompt, temperature})).text};
const color = v => v <= 35 ? "var(--good)" : v <= 60 ? "var(--mid)" : "var(--bad)";
const ring = (v, label) => `<div class="ring" data-v="${v}"><b><span>${v}<small>${label}</small></span></b></div>`;
function applyStyles(root){
  root.querySelectorAll(".ring[data-v]").forEach(el => { el.style.setProperty("--v", el.dataset.v); el.style.setProperty("--c", color(+el.dataset.v)); });
  root.querySelectorAll(".bar i[data-w]").forEach(el => { el.style.width = el.dataset.w + "%"; });
}
function scoreHtml(h){
  if (!h || !h.after) return "";
  const a = h.after, b = h.before;
  return `<div class="scores">
    <div class="gauge">${ring(b.score, "vorher")}<span style="color:var(--muted)">→</span>${ring(a.score, "nachher")}</div>
    <div><div class="det">${Object.entries(a.details).map(([k, v]) => `<span><em>${k}</em> ${v}</span>`).join("")}</div>
    ${a.hits.length ? `<div class="note warn">Noch drin: ${a.hits.map(esc).join(", ")}</div>` : ""}
    ${h.missing && h.missing.length ? `<div class="note warn">Zahlen fehlen im Ergebnis: ${h.missing.join(", ")}, bitte prüfen.</div>` : ""}
    ${h.unchanged === "all" ? `<div class="note">War schon unter dem Ziel-Wert, darum nichts geändert.</div>` : ""}
    <div class="note">KI-Signal-Wert: grobe Schätzung, kein echter Detektor. Niedriger ist besser.</div></div></div>`;
}
function settings(style){
  return {style: style || state.style, strength: +$("#strength").value, passes: +$("#passes").value, target: +$("#target").value, keepGood: $("#keepGood").checked};
}
async function humanizeText(text, style, onProgress){
  const r = {output: "", parts: []}; let total = 1;
  try {
    await Core.humanize({text, model: state.model, ...settings(style)}, hz, ev => {
      if (ev.type === "start") { total = ev.chunks; r.before = ev.before; }
      else if (ev.type === "progress") onProgress && onProgress(`Absatz ${ev.chunk + 1}/${total} · Versuch ${ev.attempt}/${ev.passes}`, Math.max(4, ev.chunk / total * 100), r);
      else if (ev.type === "chunk") { r.parts[ev.chunk] = ev.text; r.output = r.parts.join("\n\n"); }
      else if (ev.type === "done") { r.output = ev.text; r.after = ev.after; r.missing = ev.missing_numbers; r.unchanged = ev.unchanged === ev.chunks ? "all" : ev.unchanged; }
    });
  } catch (e) { r.error = "Fehler: " + errText(e); }
  delete r.parts; return r;
}
async function humanizeMsg(c, i){
  const m = c.messages[i], src = m.original || m.content;
  m.progress = {text: "Starte …", pct: 2}; m.error = null; state.live = c;
  renderSoon(c, i);
  const r = await humanizeText(src, state.style, (text, pct) => { m.progress = {text, pct}; renderSoon(c, i); });
  m.progress = null;
  if (r.error) m.error = r.error;
  else { m.original = src; m.content = r.output; m.humanized = {before: r.before, after: r.after, missing: r.missing, unchanged: r.unchanged}; m.showOrig = false; }
  state.live = null; saveChat(c); renderChat(c); stickBottom();
}
$("#styles").onclick = e => {
  const b = e.target.closest(".chip"); if (!b) return;
  state.style = b.dataset.v; store.set("style", state.style);
  document.querySelectorAll("#styles .chip").forEach(x => x.classList.toggle("on", x === b));
};
const ranges = {strength: v => ["", "Leicht", "Mittel", "Stark"][v], passes: v => v, target: v => v};
for (const k in ranges) { const el = $("#" + k); el.value = store.get(k, el.value); const f = () => { $("#" + k + "Txt").textContent = ranges[k](+el.value); store.set(k, +el.value); }; el.oninput = f; f(); }
$("#keepGood").checked = store.get("keepGood", false);
$("#keepGood").onchange = e => store.set("keepGood", e.target.checked);
$("#hInput").oninput = () => { $("#count").textContent = words($("#hInput").value) + " Wörter"; $("#hGo").disabled = state.busy || !$("#hInput").value.trim(); };
$("#hInput").onkeydown = e => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) runHuman(); };
$("#hGo").onclick = runHuman;
function renderResult(entry, prog){
  let html = `<div class="msg">`;
  if (prog) html += `<div class="prog"><div class="spin"></div><span>${esc(prog.text)}</span><div class="bar"><i data-w="${prog.pct}"></i></div></div>`;
  html += `<div class="txt">${esc(entry.output || "")}</div>`;
  if (entry.after) html += `<div class="tools"><button id="hCopy">${icon("copy")}Kopieren</button><button id="hAgain">${icon("redo")}Nochmal umschreiben</button></div>` + scoreHtml(entry);
  if (entry.error) html += `<div class="note err">${esc(entry.error)}</div>`;
  $("#out").innerHTML = html + "</div>"; applyStyles($("#out"));
  const c = $("#hCopy"); if (c) c.onclick = async () => { await navigator.clipboard.writeText(entry.output); c.lastChild.textContent = "Kopiert"; };
  const g = $("#hAgain"); if (g) g.onclick = () => { $("#hInput").value = entry.input; runHuman(); };
}
async function runHuman(){
  const text = $("#hInput").value.trim(); if (!text || state.busy) return;
  state.busy = true; $("#hGo").disabled = true;
  const entry = {input: text, output: ""};
  renderResult(entry, {text: "Starte …", pct: 2});
  Object.assign(entry, await humanizeText(text, state.style, (t, pct, part) => { entry.output = part.output; renderResult(entry, {text: t, pct}); }));
  state.busy = false; $("#hInput").oninput(); renderResult(entry);
}

/* ---------- Einstellungen ---------- */
function applyDesign(d){
  if (!d) return;
  const root = document.documentElement;
  if (d.theme === "system") delete root.dataset.theme; else root.dataset.theme = d.theme;
  root.style.setProperty("--accent", d.accent);
  root.style.setProperty("--fs", d.fontSize + "px");
  $("#brandName").textContent = d.name; document.title = d.name;
}
async function loadConfig(){ try { state.cfg = await api("config"); applyDesign(state.cfg.design); } catch {} updateStatus(); }
const SWATCHES = ["#c96442", "#2f6fd6", "#7c5cff", "#1a9e55", "#d23c78", "#d48a00", "#0f9fa8", "#555555"];
async function loadExtList(){
  const el = $("#extList"); el.textContent = "Lade …";
  try {
    const r = await api("extensions");
    const risk = {read: "harmlos", write: "ändert etwas", command: "führt etwas aus"};
    el.innerHTML = r.tools.map(t => `<div><b>${esc(t.name)}</b> <small>· ${esc(t.file)} · ${risk[t.risk]}</small><br><small>${esc(t.description)}</small></div>`).join("")
      + r.errors.map(x => `<div class="e"><b>${esc(x.file)}</b>: ${esc(x.error)}</div>`).join("")
      || `<small>Noch keine. Im Ordner liegt ein Beispiel (_beispiel-wuerfeln.js) – Unterstrich entfernen zum Einschalten.</small>`;
  } catch (e) { el.textContent = errText(e); }
}
function showTab(t){
  document.querySelectorAll("#sTabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === t));
  document.querySelectorAll("#settingsForm .tab").forEach(x => x.hidden = x.dataset.tab !== t);
  if (t === "pc") loadExtList();
}
$("#sTabs").onclick = e => { const b = e.target.closest("[data-tab]"); if (b) showTab(b.dataset.tab); };
$("#extReload").onclick = loadExtList;
$("#settingsForm").addEventListener("click", e => { const b = e.target.closest("[data-open]"); if (b) api("open", {what: b.dataset.open}).catch(x => alert(errText(x))); });
function openSettings(tab){
  const c = state.cfg; if (!c) return;
  const sel = $("#sProvider");
  sel.innerHTML = `<option value="">Aus (noch nicht eingerichtet)</option>` + Object.entries(c.providers).map(([k, p]) => `<option value="${k}">${esc(p.label)}</option>`).join("");
  sel.value = c.search.provider || "";
  $("#sKey").value = ""; $("#sKey").placeholder = c.search.hasKey ? "Gespeichert – leer lassen, um ihn zu behalten" : "Schlüssel einfügen";
  $("#sUrl").value = c.search.url || "";
  $("#sVault").value = c.vaultPath || "";
  $("#sVaultHelp").textContent = c.vaultOk ? "Vault gefunden." : "Ordner nicht gefunden – Pfad prüfen.";
  $("#sCtx").value = String(c.numCtx);
  $("#sWork").value = c.workdir || "";
  $("#sInstr").value = c.instructions || "";
  $("#dName").value = c.design.name; $("#dTheme").value = c.design.theme; $("#dAccent").value = c.design.accent;
  $("#dFont").value = String(c.design.fontSize); if (!$("#dFont").value) $("#dFont").value = "15.5";
  $("#dSwatches").innerHTML = SWATCHES.map(x => `<button type="button" data-sw="${x}" title="${x}"></button>`).join("");
  $("#dSwatches").querySelectorAll("[data-sw]").forEach(b => b.style.background = b.dataset.sw);
  const preview = () => applyDesign({name: $("#dName").value || "Atlas", theme: $("#dTheme").value, accent: $("#dAccent").value, fontSize: +$("#dFont").value});
  $("#dSwatches").onclick = e => { const b = e.target.closest("[data-sw]"); if (b) { $("#dAccent").value = b.dataset.sw; preview(); } };
  for (const id of ["#dName", "#dTheme", "#dAccent", "#dFont"]) $(id).oninput = preview;
  const sync = () => {
    const p = c.providers[sel.value];
    $("#sKeyRow").hidden = !p || p.needs !== "key"; $("#sUrlRow").hidden = !p || p.needs !== "url";
    $("#sHelp").textContent = p ? p.help : "Ohne Suchdienst kann die KI nicht im Internet suchen. Seiten lesen, die du ihr gibst, geht trotzdem.";
  };
  sel.onchange = sync; sync();
  showTab(typeof tab === "string" ? tab : "allg");
  $("#settings").showModal();
}
$("#openSettings").onclick = () => openSettings();
$("#settings").addEventListener("close", async () => {
  if ($("#settings").returnValue !== "save") { applyDesign(state.cfg && state.cfg.design); return; }
  const patch = {vaultPath: $("#sVault").value.trim(), numCtx: +$("#sCtx").value, workdir: $("#sWork").value.trim(), instructions: $("#sInstr").value,
    design: {name: $("#dName").value.trim() || "Atlas", theme: $("#dTheme").value, accent: $("#dAccent").value, fontSize: +$("#dFont").value},
    search: {provider: $("#sProvider").value, url: $("#sUrl").value.trim(), ...($("#sKey").value.trim() ? {key: $("#sKey").value.trim()} : {})}};
  try { state.cfg = await api("config", patch); applyDesign(state.cfg.design); } catch (e) { alert("Speichern fehlgeschlagen: " + errText(e)); }
  updateStatus();
});

/* ---------- Start ---------- */
(function greet(){
  const h = new Date().getHours();
  $("#greet").textContent = h < 11 ? "Guten Morgen" : h < 18 ? "Was liegt an?" : "Guten Abend";
})();
document.querySelectorAll("#styles .chip").forEach(x => x.classList.toggle("on", x.dataset.v === state.style));
syncToggles(); renderHist(); renderChat(); setMode("chat");
loadModels(); loadConfig();
$("#input").focus();
