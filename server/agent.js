// Die Chat-Schleife: Modell antwortet, ruft bei Bedarf Werkzeuge auf (Websuche, Vault),
// bekommt die Ergebnisse zurück und antwortet weiter. Alles wird als Ereignisse an den Browser gestreamt.
import {toolsFor, runTool, TOOL_SPECS} from "./tools.js";
import {PC_SPECS, decide, runPc, loadExtensions} from "./pc.js";

const OLLAMA = "http://127.0.0.1:11434";
const MAX_STEPS = 20;

function systemPrompt({web, vault, vaultName, pc, workdir, extDir, cssFile, extNames, instructions}) {
  const today = new Date().toLocaleDateString("de-DE", {weekday: "long", day: "numeric", month: "long", year: "numeric"});
  let s = `Du bist ein hilfreicher KI-Assistent in einer Chat-App auf dem PC des Nutzers. Heute ist ${today}. ` +
    "Antworte in der Sprache des Nutzers, klar, direkt und ohne unnötiges Drumherum. Markdown ist erlaubt (Überschriften, Listen, Code-Blöcke, Tabellen).";
  if (web) s += "\n\nDu kannst im Internet suchen (web_search) und Seiten lesen (fetch_page). Nutze das für aktuelle oder unsichere Fakten. " +
    "Lies bei wichtigen Fragen mindestens einen Treffer genau. Nenne am Ende die benutzten Quellen als Markdown-Links.";
  if (vault) s += `\n\nDu hast Zugriff auf den Obsidian-Vault des Nutzers („${vaultName}“) mit seinen Projekt-Notizen: vault_search, vault_list, vault_read. ` +
    "Wenn eine Frage seine Projekte, Regeln oder frühere Arbeit betrifft, schau zuerst im Vault nach und sag, aus welcher Notiz du es hast. " +
    "Neue Notizen anlegen (vault_create_note) oder an Notizen anhängen (vault_append) nur, wenn der Nutzer das ausdrücklich will. Bestehende Notizen kannst du nicht überschreiben.";
  if (pc) s += `\n\nDu kannst auf dem PC des Nutzers (Windows) arbeiten: pc_list, pc_read, pc_write, pc_edit und pc_run (PowerShell). Arbeitsordner: ${workdir}. ` +
    "Für Dinge, die etwas verändern, fragt Atlas den Nutzer vorher um Erlaubnis. Sag vorher in einem Satz, was du vorhast. " +
    "Wird etwas abgelehnt, mach es nicht auf anderem Weg, sondern frag nach. Lösche nichts, worum der Nutzer nicht gebeten hat. Prüf nach Änderungen das Ergebnis." +
    `\nAtlas lässt sich erweitern: Eine Erweiterung ist eine .js-Datei im Ordner ${extDir} mit \`export default {name, description, parameters, risk: "read"|"write"|"command", async run(args, ctx) {...}}\` (Node.js, ESM, name nur a-z0-9_). ` +
    `Sie ist ab der nächsten Nachricht als Werkzeug da. Das Aussehen von Atlas lässt sich mit eigenem CSS in ${cssFile} ändern (Variablen wie --accent, --bg, --text; wirkt nach dem Neuladen mit Strg+R).` +
    (extNames.length ? `\nGeladene Erweiterungen: ${extNames.join(", ")}.` : "");
  if (instructions && instructions.trim()) s += "\n\nAnweisungen des Nutzers (immer beachten):\n" + instructions.trim().slice(0, 8000);
  return s;
}

/** Kurzfassung eines Werkzeug-Ergebnisses fürs Modell (große Seiten nicht doppelt schicken). */
function forModel(res) {
  return JSON.stringify(res.ok ? res.data : {error: res.error}).slice(0, 24000);
}

async function* ndjson(body) {
  const dec = new TextDecoder(); let buf = "";
  for await (const chunk of body) {
    buf += dec.decode(chunk, {stream: true});
    let i; while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line) yield JSON.parse(line);
    }
  }
  if (buf.trim()) yield JSON.parse(buf);
}

/**
 * req: {model, messages:[{role, content, images?}], web, vault, think}
 * emit: Ereignisse {type: "thinking"|"token"|"tool_call"|"tool_result"|"done"|"error"}
 */
export async function chat(req, ctx, emit, signal) {
  const allow = {web: !!req.web, vault: !!req.vault && !!ctx.vault, pc: !!req.pc};
  const mode = ["ask", "auto", "full"].includes(req.perm) ? req.perm : "ask";
  const always = new Set(Array.isArray(req.always) ? req.always.map(String) : []);

  await assertLocal(req.model);
  // Eigene Erweiterungen bei jedem Chat frisch laden (so wirken neue Dateien sofort)
  const ext = allow.pc ? await loadExtensions(ctx.extDir, new Set([...Object.keys(TOOL_SPECS), ...Object.keys(PC_SPECS)])) : {tools: {}, errors: []};
  for (const e of ext.errors) emit({type: "notice", text: `Erweiterung ${e.file} nicht geladen: ${e.error}`});
  const sys = systemPrompt({...allow, vaultName: ctx.cfg.vaultPath, workdir: ctx.workdir, extDir: ctx.extDir, cssFile: ctx.cssFile,
    extNames: Object.keys(ext.tools), instructions: ctx.cfg.instructions});
  const fn = (name, s) => ({type: "function", function: {name, description: s.description, parameters: s.parameters}});
  const tools = [...toolsFor(allow), ...(allow.pc ? [...Object.entries(PC_SPECS), ...Object.entries(ext.tools)].map(([n, s]) => fn(n, s)) : [])];
  const messages = [{role: "system", content: sys}, ...req.messages.map(m => {
    const out = {role: m.role, content: m.content || ""};
    if (m.images && m.images.length) out.images = m.images;
    return out;
  })];

  let wrote = false;
  for (let step = 0; step < MAX_STEPS; step++) {
    const body = {model: req.model, messages, stream: true, think: !!req.think,
      options: {num_ctx: ctx.cfg.numCtx || 16384, temperature: 0.7}};
    if (tools.length) body.tools = tools;
    const r = await fetch(OLLAMA + "/api/chat", {method: "POST", body: JSON.stringify(body), signal});
    if (!r.ok) {
      const t = await r.text().catch(() => "");
      if (r.status === 404) throw new Error(`Modell '${req.model}' kennt Ollama nicht.`);
      if (/does not support tools/i.test(t) && tools.length) throw new Error(`${req.model} kann keine Werkzeuge benutzen. Websuche, Vault und PC ausschalten oder ein anderes Modell wählen.`);
      if (/does not support thinking/i.test(t)) throw new Error(`${req.model} kann nicht „nachdenken“. Den Schalter ausschalten.`);
      throw new Error(`Ollama-Fehler ${r.status}: ${t.slice(0, 200)}`);
    }
    let content = "", thinking = "", calls = [];
    for await (const ev of ndjson(r.body)) {
      if (ev.error) throw new Error(ev.error);
      const m = ev.message || {};
      if (m.thinking) { thinking += m.thinking; emit({type: "thinking", text: m.thinking}); }
      if (m.content) {
        if (!content && wrote && !/^\s/.test(m.content)) emit({type: "token", text: "\n\n"}); // neuer Absatz nach Werkzeug-Schritten
        content += m.content; wrote = true; emit({type: "token", text: m.content});
      }
      if (m.tool_calls) calls.push(...m.tool_calls);
      if (ev.done) emit({type: "stats", evalCount: ev.eval_count, evalMs: Math.round((ev.eval_duration || 0) / 1e6)});
    }
    if (!calls.length) { emit({type: "done"}); return; }

    messages.push({role: "assistant", content, ...(thinking ? {thinking} : {}), tool_calls: calls});
    for (const c of calls) {
      const name = c.function?.name, args = c.function?.arguments || {};
      const id = Math.random().toString(36).slice(2, 10);
      const pcSpec = allow.pc && (PC_SPECS[name] || ext.tools[name]);
      emit({type: "tool_call", id, name, args, write: !!TOOL_SPECS[name]?.write || (pcSpec && pcSpec.risk !== "read"), ext: !!ext.tools[name]});
      let res;
      if (pcSpec) {
        const d = decide({name, args, risk: pcSpec.risk, mode, workdir: ctx.workdir});
        let ok = !d.ask || (d.alwaysKey && always.has(d.alwaysKey)), note = "";
        if (!ok) {
          const ans = await ctx.askPermission({id, name, args, reason: d.reason, alwaysKey: d.alwaysKey, alwaysLabel: d.alwaysLabel}, signal);
          ok = ans.decision === "allow" || ans.decision === "always";
          if (ans.decision === "always" && d.alwaysKey) always.add(d.alwaysKey);
          note = ans.note || "";
          emit({type: "permission_done", id, decision: ans.decision, alwaysKey: ans.decision === "always" ? d.alwaysKey : null});
        }
        if (signal.aborted) return;
        if (!ok) res = {ok: false, error: "Der Nutzer hat das nicht erlaubt." + (note ? " Seine Nachricht: " + note : "")};
        else {
          try {
            const data = PC_SPECS[name] ? await runPc(name, args, {workdir: ctx.workdir, vaultPath: ctx.vault ? ctx.cfg.vaultPath : null, signal})
              : await ext.tools[name].run(args, {workdir: ctx.workdir, signal});
            res = {ok: true, data: data === undefined ? "ok" : data};
          } catch (e) { res = {ok: false, error: e.message}; }
        }
      } else res = await runTool(name, args, {vault: ctx.vault, allow, cfg: ctx.cfg});
      emit({type: "tool_result", id, name, ok: res.ok, error: res.error, data: res.data});
      messages.push({role: "tool", tool_name: name, content: forModel(res)});
    }
    if (signal.aborted) return;
  }
  emit({type: "token", text: "\n\n_(Abgebrochen: zu viele Werkzeug-Schritte hintereinander.)_"});
  emit({type: "done"});
}

/** Ein einzelner Umschreib-Versuch für den Humanizer (ohne Werkzeuge). */
export async function generate({model, prompt, temperature}, signal) {
  await assertLocal(model);
  const r = await fetch(OLLAMA + "/api/generate", {method: "POST", signal, body: JSON.stringify({model, prompt, stream: false, think: false,
    options: {temperature, top_p: 0.95, repeat_penalty: 1.15, num_ctx: 4096}})});
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.error || `Ollama-Fehler ${r.status}`);
  return j.response || "";
}

/** Nur Modelle, die auf diesem PC laufen: keine Ollama-Cloud-Modelle (die schicken den Text an ollama.com). */
const isCloud = m => Boolean(m.remote_host || m.remote_model) || /[:-]cloud$/i.test(m.name || m.model || "");

async function localModels() {
  const j = await (await fetch(OLLAMA + "/api/tags", {signal: AbortSignal.timeout(4000)})).json();
  return (j.models || []).filter(m => !isCloud(m));
}

async function assertLocal(model) {
  let list;
  try { list = await localModels(); } catch { throw new Error("Ollama läuft nicht. Bitte die Ollama-App starten."); }
  if (!list.some(m => m.name === model)) throw new Error(`„${model}“ ist kein lokales Modell. Atlas benutzt nur Modelle, die auf deinem PC laufen.`);
}

export async function models() {
  try {
    const list = await localModels();
    return {ollamaOk: true, models: list.map(m => ({id: m.name, label: prettyName(m.name), size: m.size}))};
  } catch { return {ollamaOk: false, models: []}; }
}

function prettyName(id) {
  const m = id.match(/^hf\.co\/[^/]+\/([^:]+)(?::(.+))?$/i); // hf.co/AtomicChat/Qwen4-35B-A3B-Uncensored-GGUF:AD-IQ3_S
  if (m) return m[1].replace(/-GGUF$/i, "").replace(/-/g, " ");
  return id;
}
