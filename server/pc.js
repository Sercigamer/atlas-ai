// PC-Werkzeuge (Dateien, PowerShell) und eigene Erweiterungen.
// Ob ein Aufruf einfach laufen darf oder erst der Nutzer gefragt wird, entscheidet decide().
// Die eigentliche Rückfrage macht agent.js über die Oberfläche.
import fs from "node:fs/promises";
import fss from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawn} from "node:child_process";
import {pathToFileURL} from "node:url";

// ---------------------------------------------------------------- Werkzeug-Beschreibungen
const P = (description) => ({type: "string", description});
export const PC_SPECS = {
  pc_list: {risk: "read", description: "Listet Dateien und Ordner in einem Ordner auf dem PC des Nutzers auf.",
    parameters: {type: "object", properties: {path: P("Ordner, absolut (C:\\...) oder relativ zum Arbeitsordner. Leer = Arbeitsordner.")}}},
  pc_read: {risk: "read", description: "Liest eine Textdatei vom PC des Nutzers.",
    parameters: {type: "object", properties: {path: P("Datei, absolut oder relativ zum Arbeitsordner")}, required: ["path"]}},
  pc_write: {risk: "write", description: "Legt eine Datei an oder ersetzt ihren Inhalt komplett. Ordner werden automatisch angelegt.",
    parameters: {type: "object", properties: {path: P("Datei, absolut oder relativ zum Arbeitsordner"), content: P("Kompletter neuer Inhalt")}, required: ["path", "content"]}},
  pc_edit: {risk: "write", description: "Ersetzt in einer Datei eine Textstelle. old_text muss genau einmal vorkommen (oder all=true).",
    parameters: {type: "object", properties: {path: P("Datei"), old_text: P("Exakter alter Text"), new_text: P("Neuer Text"),
      all: {type: "boolean", description: "Alle Vorkommen ersetzen"}}, required: ["path", "old_text", "new_text"]}},
  pc_run: {risk: "command", description: "Führt einen PowerShell-Befehl auf dem PC des Nutzers aus und gibt die Ausgabe zurück. Für Programme starten, Dateien verschieben, Infos abfragen usw.",
    parameters: {type: "object", properties: {command: P("PowerShell-Befehl"), cwd: P("Ordner, in dem der Befehl läuft (Standard: Arbeitsordner)"),
      timeout: {type: "number", description: "Sekunden bis zum Abbruch (Standard 120, höchstens 600)"}}, required: ["command"]}},
};

// ---------------------------------------------------------------- Pfade
export function expandPath(p, workdir) {
  let s = String(p ?? "").trim().replace(/^["']|["']$/g, "");
  s = s.replace(/%([A-Za-z0-9_()]+)%/g, (m, v) => process.env[v] ?? m);
  if (s === "~" || s.startsWith("~/") || s.startsWith("~\\")) s = path.join(os.homedir(), s.slice(1));
  return path.resolve(workdir, s || ".");
}
const inside = (abs, dir) => { const a = abs.toLowerCase(), d = path.resolve(dir).toLowerCase(); return a === d || a.startsWith(d + path.sep); };

/** Dateien, bei denen immer nachgefragt wird (Schlüssel, Passwörter, Browser-Daten …). */
const SENSITIVE = [/[\\/]\.ssh([\\/]|$)/i, /[\\/]\.aws([\\/]|$)/i, /[\\/]\.env(\.|$)/i, /credential/i, /[\\/]Login Data/i, /[\\/]Cookies$/i,
  /[\\/]AppData[\\/]Roaming[\\/]Atlas[\\/]config\.json$/i, /\.(pem|key|pfx|kdbx)$/i, /[\\/]Windows([\\/]|$)/i, /[\\/]Program Files/i];
export const sensitive = abs => SENSITIVE.some(re => re.test(abs));

/** Befehle, die auch im Auto-Modus erst nachfragen: löschen, Systemeinstellungen, Downloads, Installationen, Herunterfahren … */
const DANGER = /\b(Remove-Item|rm|rmdir|rd|del|erase|Clear-Content|Clear-RecycleBin|Format-Volume|diskpart|Stop-Computer|Restart-Computer|shutdown|logoff|reg(\.exe)?\s+(add|delete|import)|(Set|New|Remove)-ItemProperty|bcdedit|cipher|Set-ExecutionPolicy|Invoke-WebRequest|iwr|Invoke-RestMethod|irm|curl|wget|Start-BitsTransfer|Invoke-Expression|iex|-Verb\s+RunAs|takeown|icacls|net\s+(user|localgroup|share)|schtasks|sc(\.exe)?\s+(delete|config|create)|Stop-Process|taskkill|kill|winget|choco|scoop|msiexec|pip\s+install|npm\s+(i|install|publish)|git\s+(push|reset|clean)|Set-MpPreference|Disable-|Uninstall-|Move-Item|mv|Rename-Item)\b/i;
export const dangerous = cmd => DANGER.test(String(cmd || ""));

// ---------------------------------------------------------------- Erlaubnis
/**
 * Entscheidet, ob ein Werkzeugaufruf ohne Rückfrage laufen darf.
 * mode: "ask" (Fragen), "auto" (Auto), "full" (Alles erlauben).
 * Ergebnis: {ask: boolean, reason, alwaysKey, alwaysLabel}
 */
export function decide({name, args, risk, mode, workdir}) {
  const a = args || {};
  const target = a.path != null ? expandPath(a.path, workdir) : null;
  const cmdWord = name === "pc_run" ? (String(a.command || "").trim().match(/^[&.\s'"]*([\w.:\\/-]+)/) || [])[1] || "" : "";
  const always = risk === "read" ? null
    : name === "pc_run" ? (dangerous(a.command) ? null : {key: "pc_run:" + cmdWord.toLowerCase(), label: `„${cmdWord}“-Befehle`})
    : risk === "write" && target ? {key: "write:" + path.dirname(target).toLowerCase(), label: `Dateien in „${path.basename(path.dirname(target)) || path.dirname(target)}“ ändern`}
    : {key: name, label: name};
  const res = (ask, reason) => ({ask, reason, alwaysKey: always && always.key, alwaysLabel: always && always.label});
  if (mode === "full") return res(false, "");
  if (target && sensitive(target)) return res(true, "Geschützte Datei oder Systemordner");
  if (risk === "read") {
    if (mode === "auto" || !target || inside(target, workdir)) return res(false, "");
    return res(true, "Liegt außerhalb des Arbeitsordners");
  }
  if (mode === "auto") {
    if (risk === "write") return target && !inside(target, workdir) ? res(true, "Schreibt außerhalb des Arbeitsordners") : res(false, "");
    if (name === "pc_run") return dangerous(a.command) ? res(true, "Kann etwas löschen, installieren oder am System ändern") : res(false, "");
    return res(false, "");
  }
  return res(true, risk === "command" ? "Befehl auf deinem PC" : "Verändert Dateien");
}

// ---------------------------------------------------------------- Ausführen
const MAX_OUT = 20000;
const clip = s => s.length > MAX_OUT ? s.slice(0, MAX_OUT / 2) + `\n\n… (${s.length - MAX_OUT} Zeichen ausgelassen) …\n\n` + s.slice(-MAX_OUT / 2) : s;

export async function runPc(name, args, {workdir, vaultPath, signal}) {
  const a = args || {};
  await fs.mkdir(workdir, {recursive: true}).catch(() => {});
  switch (name) {
    case "pc_list": {
      const dir = expandPath(a.path, workdir);
      const items = await fs.readdir(dir, {withFileTypes: true}).catch(e => { throw new Error(`Ordner nicht lesbar: ${dir} (${e.code})`); });
      const out = [];
      for (const e of items.slice(0, 500)) {
        const st = e.isFile() ? await fs.stat(path.join(dir, e.name)).catch(() => null) : null;
        out.push({name: e.name, type: e.isDirectory() ? "ordner" : "datei", ...(st ? {size: st.size} : {})});
      }
      return {path: dir, items: out, more: Math.max(0, items.length - 500)};
    }
    case "pc_read": {
      const file = expandPath(a.path, workdir);
      const buf = await fs.readFile(file).catch(e => { throw new Error(`Datei nicht lesbar: ${file} (${e.code})`); });
      if (buf.subarray(0, 8000).includes(0)) throw new Error("Das ist keine Textdatei.");
      const text = buf.toString("utf8");
      return {path: file, text: text.slice(0, 40000), truncated: text.length > 40000, size: buf.length};
    }
    case "pc_write": case "pc_edit": {
      const file = expandPath(a.path, workdir);
      if (vaultPath && inside(file, vaultPath)) throw new Error("Notizen im Obsidian-Vault werden nicht über PC-Werkzeuge geändert. Dafür vault_create_note oder vault_append nehmen.");
      if (name === "pc_write") {
        const existed = fss.existsSync(file);
        await fs.mkdir(path.dirname(file), {recursive: true});
        await fs.writeFile(file, String(a.content ?? ""), "utf8");
        return {path: file, created: !existed, bytes: Buffer.byteLength(String(a.content ?? ""))};
      }
      const old = await fs.readFile(file, "utf8").catch(e => { throw new Error(`Datei nicht lesbar: ${file} (${e.code})`); });
      const from = String(a.old_text ?? "");
      if (!from) throw new Error("old_text fehlt.");
      const count = old.split(from).length - 1;
      if (!count) throw new Error("old_text kommt in der Datei nicht vor. Erst pc_read benutzen und exakt kopieren.");
      if (count > 1 && !a.all) throw new Error(`old_text kommt ${count}-mal vor. Mehr Text drumherum angeben oder all=true.`);
      await fs.writeFile(file, a.all ? old.split(from).join(String(a.new_text ?? "")) : old.replace(from, () => String(a.new_text ?? "")), "utf8");
      return {path: file, replaced: a.all ? count : 1};
    }
    case "pc_run": return runCommand(String(a.command || ""), a.cwd ? expandPath(a.cwd, workdir) : workdir, a.timeout, signal);
  }
  throw new Error("Unbekanntes PC-Werkzeug " + name);
}

export function runCommand(command, cwd, timeout, signal) {
  if (!command.trim()) return Promise.reject(new Error("Kein Befehl angegeben."));
  const secs = Math.min(Math.max(Number(timeout) || 120, 5), 600);
  const win = process.platform === "win32";
  const exe = win ? "powershell.exe" : "sh";
  const argv = win ? ["-NoProfile", "-NonInteractive", "-Command", "[Console]::OutputEncoding=[Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; " + command]
    : ["-c", command];
  return new Promise((resolve) => {
    let out = "", done = false, timedOut = false;
    const p = spawn(exe, argv, {cwd, windowsHide: true, env: process.env});
    const kill = () => { try { if (win) spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"], {windowsHide: true}); else p.kill("SIGKILL"); } catch {} };
    const timer = setTimeout(() => { timedOut = true; kill(); }, secs * 1000);
    const onAbort = () => kill();
    signal && signal.addEventListener("abort", onAbort, {once: true});
    p.stdout.on("data", d => { out += d.toString("utf8"); if (out.length > 4 * MAX_OUT) out = out.slice(-2 * MAX_OUT); });
    p.stderr.on("data", d => { out += d.toString("utf8"); });
    const finish = (code, err) => {
      if (done) return; done = true; clearTimeout(timer); signal && signal.removeEventListener("abort", onAbort);
      resolve({command, cwd, exitCode: code, output: clip(out.trim()) || "(keine Ausgabe)", ...(timedOut ? {timedOut: true} : {}), ...(err ? {error: err} : {})});
    };
    p.on("error", e => finish(-1, e.message));
    p.on("close", code => finish(code));
  });
}

// ---------------------------------------------------------------- Eigene Erweiterungen
// Jede .js/.mjs-Datei im Erweiterungs-Ordner (nicht mit _ am Anfang) exportiert ein Werkzeug oder eine Liste davon:
// export default {name, description, parameters, risk: "read"|"write"|"command", async run(args, ctx) {...}}
const NAME_OK = /^[a-z][a-z0-9_]{1,40}$/;

export async function loadExtensions(dir, reserved = new Set()) {
  const tools = {}, errors = [];
  let files = [];
  try { files = (await fs.readdir(dir)).filter(f => /\.m?js$/i.test(f) && !f.startsWith("_")); } catch { return {tools, errors}; }
  for (const f of files.sort()) {
    const abs = path.join(dir, f);
    try {
      const st = await fs.stat(abs);
      const mod = await import(pathToFileURL(abs).href + "?v=" + st.mtimeMs);
      const list = [].concat(mod.default ?? mod.tools ?? []);
      if (!list.length) throw new Error("exportiert kein Werkzeug (export default {...})");
      for (const t of list) {
        if (!t || !NAME_OK.test(t.name || "")) throw new Error(`ungültiger Name „${t && t.name}“ (nur a-z, 0-9, _)`);
        if (reserved.has(t.name) || tools[t.name]) throw new Error(`Name „${t.name}“ ist schon vergeben`);
        if (typeof t.run !== "function") throw new Error(`${t.name}: run() fehlt`);
        tools[t.name] = {file: f, description: String(t.description || t.name), parameters: t.parameters || {type: "object", properties: {}},
          risk: ["read", "write", "command"].includes(t.risk) ? t.risk : "write", run: t.run};
      }
    } catch (e) { errors.push({file: f, error: e.message}); }
  }
  return {tools, errors};
}

export const EXT_README = `# Atlas-Erweiterungen

Jede .js-Datei in diesem Ordner wird beim nächsten Chat geladen und ist dann ein Werkzeug,
das die KI benutzen kann (Schalter „PC“ muss an sein). Dateien mit _ am Anfang werden ignoriert.

Aufbau:

\`\`\`js
export default {
  name: "wuerfeln",                      // nur a-z, 0-9, _
  description: "Würfelt eine Zahl.",     // so erkennt die KI, wofür es ist
  parameters: {type: "object", properties: {seiten: {type: "number"}}},
  risk: "read",                          // "read" = harmlos, "write" = ändert etwas, "command" = führt etwas aus
  async run(args, ctx) {                 // ctx.workdir = Arbeitsordner
    return {zahl: 1 + Math.floor(Math.random() * (args.seiten || 6))};
  },
};
\`\`\`

Bei "write" und "command" fragt Atlas im Modus „Fragen“ vorher um Erlaubnis.
Du kannst Atlas auch einfach bitten: „Bau dir eine Erweiterung, die …“.
`;

export const EXT_EXAMPLE = `// Beispiel. Zum Einschalten den Unterstrich am Anfang des Dateinamens entfernen.
export default {
  name: "wuerfeln",
  description: "Würfelt eine zufällige Zahl (Standard: 6 Seiten).",
  parameters: {type: "object", properties: {seiten: {type: "number", description: "Anzahl Seiten"}}},
  risk: "read",
  async run(args) {
    const seiten = Math.max(2, Math.floor(args.seiten || 6));
    return {seiten, zahl: 1 + Math.floor(Math.random() * seiten)};
  },
};
`;
