// Atlas – kleiner Node-Server (ohne Zusatzpakete) für die KI-App.
// Start: node server/server.js [--open] [--auto-exit]   ->  http://127.0.0.1:8770
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import * as agent from "./agent.js";
import {Vault, SEARCH_PROVIDERS} from "./tools.js";
import {EXT_README, EXT_EXAMPLE, loadExtensions} from "./pc.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UI = path.join(ROOT, "ui");
const PORT = Number(process.env.HUMANIZER_PORT) || 8770;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const DATA = path.join(process.env.APPDATA || os.homedir(), "Atlas");
const OLD_DATA = path.join(process.env.APPDATA || os.homedir(), "Humanizer"); // Name bis 2.1.0
const CONFIG = path.join(DATA, "config.json");
const EXT_DIR = path.join(DATA, "erweiterungen");
const CSS_FILE = path.join(DATA, "eigenes.css");
const args = new Set(process.argv.slice(2));

// ---------------------------------------------------------------- Einstellungen
const DEFAULTS = {vaultPath: path.join(os.homedir(), "Documents", "Obsidian"), numCtx: 16384, search: {provider: "", key: "", url: ""},
  workdir: path.join(os.homedir(), "Documents", "Atlas"), instructions: "",
  design: {theme: "system", accent: "#c96442", fontSize: 15.5, name: "Atlas"}};
function loadConfig() {
  // Einstellungen vom alten Namen einmalig übernehmen
  const old = path.join(OLD_DATA, "config.json");
  if (!fs.existsSync(CONFIG) && fs.existsSync(old)) { fs.mkdirSync(DATA, {recursive: true}); fs.copyFileSync(old, CONFIG); }
  try { const c = JSON.parse(fs.readFileSync(CONFIG, "utf8")); return {...DEFAULTS, ...c, search: {...DEFAULTS.search, ...(c.search || {})}, design: {...DEFAULTS.design, ...(c.design || {})}}; }
  catch { return structuredClone(DEFAULTS); }
}
let cfg = loadConfig();
const vaultFor = c => (c.vaultPath && fs.existsSync(c.vaultPath) ? new Vault(c.vaultPath) : null);
let vault = vaultFor(cfg);

// Erweiterungs-Ordner mit Anleitung und Beispiel anlegen
function initExtDir() {
  try {
    if (fs.existsSync(EXT_DIR)) return;
    fs.mkdirSync(EXT_DIR, {recursive: true});
    fs.writeFileSync(path.join(EXT_DIR, "LIESMICH.md"), EXT_README, "utf8");
    fs.writeFileSync(path.join(EXT_DIR, "_beispiel-wuerfeln.js"), EXT_EXAMPLE, "utf8");
    if (!fs.existsSync(CSS_FILE)) fs.writeFileSync(CSS_FILE, "/* Eigenes Aussehen für Atlas. Beispiel:\n:root { --accent: #7c5cff; --radius: 12px; }\nWirkt nach Strg+R im Atlas-Fenster. */\n", "utf8");
  } catch {}
}
initExtDir();

const safeColor = c => /^#[0-9a-f]{6}$/i.test(c || "") ? c : DEFAULTS.design.accent;
function cleanDesign(d) {
  d = {...DEFAULTS.design, ...(d || {})};
  return {theme: ["system", "hell", "dunkel"].includes(d.theme) ? d.theme : "system", accent: safeColor(d.accent),
    fontSize: Math.min(20, Math.max(12, Number(d.fontSize) || 15.5)), name: String(d.name || "Atlas").slice(0, 30)};
}

function publicConfig() {
  return {vaultPath: cfg.vaultPath, vaultOk: !!vault, numCtx: cfg.numCtx,
    workdir: cfg.workdir, extDir: EXT_DIR, cssFile: CSS_FILE, instructions: cfg.instructions || "", design: cleanDesign(cfg.design),
    search: {provider: cfg.search.provider, url: cfg.search.url, hasKey: !!cfg.search.key},
    providers: SEARCH_PROVIDERS};
}
async function saveConfig(patch) {
  const next = {...cfg, ...patch, search: {...cfg.search, ...(patch.search || {})}, design: cleanDesign({...cfg.design, ...(patch.design || {})})};
  if (typeof next.workdir !== "string" || !path.isAbsolute(next.workdir.trim())) next.workdir = DEFAULTS.workdir;
  next.workdir = next.workdir.trim(); next.instructions = String(next.instructions || "").slice(0, 8000);
  if (patch.search && patch.search.key === undefined) next.search.key = cfg.search.key; // leeres Feld = Schlüssel behalten
  if (typeof next.numCtx !== "number" || next.numCtx < 2048) next.numCtx = DEFAULTS.numCtx;
  await fsp.mkdir(DATA, {recursive: true});
  await fsp.writeFile(CONFIG, JSON.stringify(next, null, 2), "utf8");
  cfg = next; vault = vaultFor(cfg);
}

// ---------------------------------------------------------------- Hilfen
const TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".json": "application/json", ".webmanifest": "application/manifest+json"};

function send(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"});
  res.end(body);
}
async function readJson(req, limit = 40_000_000) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw new Error("Anfrage zu groß"); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}
/** Nur die eigene App darf die API benutzen (schützt den Vault vor fremden Webseiten im Browser). */
function trusted(req) {
  const host = req.headers.host || "";
  if (host !== `127.0.0.1:${PORT}` && host !== `localhost:${PORT}`) return false;
  const origin = req.headers.origin;
  if (origin && origin !== ORIGIN && origin !== `http://localhost:${PORT}`) return false;
  return req.headers["x-atlas"] === "1";
}

let lastPing = Date.now();

// Offene Erlaubnis-Fragen: id -> resolve({decision, note})
const pending = new Map();
function askPermission(info, signal) {
  return new Promise(resolve => {
    const done = ans => { pending.delete(info.id); signal.removeEventListener("abort", onAbort); resolve(ans); };
    const onAbort = () => done({decision: "deny", note: "abgebrochen"});
    pending.set(info.id, done);
    signal.addEventListener("abort", onAbort, {once: true});
    info.emit({type: "permission", id: info.id, name: info.name, args: info.args, reason: info.reason, alwaysKey: info.alwaysKey, alwaysLabel: info.alwaysLabel});
  });
}

// ---------------------------------------------------------------- Server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, ORIGIN);
  try {
    if (url.pathname.startsWith("/api/")) {
      if (!trusted(req)) return send(res, 403, {error: "Nur aus der Atlas-App erlaubt."});
      lastPing = Date.now();
      if (req.method === "GET" && url.pathname === "/api/models") return send(res, 200, await agent.models());
      if (req.method === "GET" && url.pathname === "/api/config") return send(res, 200, publicConfig());
      if (req.method === "POST" && url.pathname === "/api/config") { await saveConfig(await readJson(req)); return send(res, 200, publicConfig()); }
      if (req.method === "POST" && url.pathname === "/api/ping") return send(res, 200, {ok: true});
      if (req.method === "POST" && url.pathname === "/api/permission") {
        const b = await readJson(req, 100_000);
        const done = pending.get(String(b.id));
        if (!done) return send(res, 404, {error: "Diese Anfrage ist nicht mehr offen."});
        done({decision: ["allow", "always", "deny"].includes(b.decision) ? b.decision : "deny", note: String(b.note || "").slice(0, 2000)});
        return send(res, 200, {ok: true});
      }
      if (req.method === "GET" && url.pathname === "/api/extensions") {
        const {tools, errors} = await loadExtensions(EXT_DIR);
        return send(res, 200, {dir: EXT_DIR, tools: Object.entries(tools).map(([name, t]) => ({name, file: t.file, risk: t.risk, description: t.description})), errors});
      }
      if (req.method === "POST" && url.pathname === "/api/open") {
        // Nur feste Ordner öffnen, nie einen Pfad aus der Anfrage
        const {what} = await readJson(req, 10_000);
        const target = {ext: EXT_DIR, data: DATA, work: cfg.workdir}[what];
        if (!target) return send(res, 400, {error: "unbekannt"});
        initExtDir(); await fsp.mkdir(target, {recursive: true});
        spawn("explorer.exe", [target], {detached: true, stdio: "ignore"}).unref();
        return send(res, 200, {ok: true});
      }
      if (req.method === "POST" && url.pathname === "/api/generate") {
        const body = await readJson(req);
        const ac = new AbortController(); res.on("close", () => { if (!res.writableEnded) ac.abort(); });
        try { return send(res, 200, {text: await agent.generate(body, ac.signal)}); }
        catch (e) { return send(res, 500, {error: e.message}); }
      }
      if (req.method === "POST" && url.pathname === "/api/chat") {
        const body = await readJson(req);
        res.writeHead(200, {"Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store"});
        const ac = new AbortController();
        res.on("close", () => ac.abort()); // Stopp-Knopf oder Fenster zu
        const emit = ev => { if (!res.writableEnded) res.write(JSON.stringify(ev) + "\n"); };
        const ctx = {cfg, vault, workdir: cfg.workdir, extDir: EXT_DIR, cssFile: CSS_FILE,
          askPermission: (info, signal) => askPermission({...info, emit}, signal)};
        try { await agent.chat(body, ctx, emit, ac.signal); }
        catch (e) { if (!ac.signal.aborted) emit({type: "error", message: e.message}); }
        return res.end();
      }
      return send(res, 404, {error: "unbekannt"});
    }

    // Eigenes CSS des Nutzers
    if (url.pathname === "/eigenes.css") {
      const css = await fsp.readFile(CSS_FILE).catch(() => Buffer.from(""));
      res.writeHead(200, {"Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store"});
      return res.end(css);
    }
    // Oberfläche ausliefern
    let p = decodeURIComponent(url.pathname);
    if (p === "/") p = "/index.html";
    const abs = path.resolve(UI, "." + p);
    if (!abs.startsWith(UI + path.sep)) { res.writeHead(403); return res.end(); }
    const data = await fsp.readFile(abs).catch(() => null);
    if (!data) { res.writeHead(404); return res.end("Nicht gefunden"); }
    res.writeHead(200, {"Content-Type": TYPES[path.extname(abs)] || "application/octet-stream", "Cache-Control": "no-cache",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"});
    res.end(data);
  } catch (e) {
    if (!res.headersSent) send(res, 500, {error: e.message}); else res.end();
  }
});

function openWindow() {
  // Eigenes App-Fenster über Edge (ohne Adressleiste), sonst normaler Browser
  const edge = [process.env["ProgramFiles(x86)"], process.env.ProgramFiles, process.env.LOCALAPPDATA]
    .filter(Boolean).map(d => path.join(d, "Microsoft", "Edge", "Application", "msedge.exe")).find(f => fs.existsSync(f));
  if (edge) spawn(edge, [`--app=${ORIGIN}`, "--window-size=1200,820"], {detached: true, stdio: "ignore"}).unref();
  else spawn("cmd", ["/c", "start", "", ORIGIN], {detached: true, stdio: "ignore", windowsHide: true}).unref();
}

server.on("error", e => {
  if (e.code === "EADDRINUSE") { // läuft schon: nur das Fenster öffnen
    console.log(`Atlas läuft schon auf ${ORIGIN}`);
    if (args.has("--open")) openWindow();
    process.exit(0);
  }
  throw e;
});
server.listen(PORT, "127.0.0.1", () => {
  console.log(`Atlas läuft auf ${ORIGIN}  (Vault: ${vault ? cfg.vaultPath : "nicht gefunden"})`);
  if (args.has("--open")) openWindow();
});

// Mit --auto-exit beendet sich der Server, wenn das App-Fenster 3 Minuten lang zu ist
if (args.has("--auto-exit")) setInterval(() => { if (Date.now() - lastPing > 180_000) process.exit(0); }, 30_000).unref();
