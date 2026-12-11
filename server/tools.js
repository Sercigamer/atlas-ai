// Werkzeuge, die das Modell aufrufen darf: Websuche (DuckDuckGo), Seite lesen, Obsidian-Vault.
// Der Vault darf nur gelesen werden; neue Notizen anlegen und an Notizen anhängen ist erlaubt,
// Überschreiben und Löschen nicht.
import fs from "node:fs/promises";
import path from "node:path";
import net from "node:net";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

// ---------------------------------------------------------------- HTML -> Text
const ENTITIES = {amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  auml: "ä", ouml: "ö", uuml: "ü", Auml: "Ä", Ouml: "Ö", Uuml: "Ü", szlig: "ß", euro: "€", laquo: "«", raquo: "»"};
export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : m; }
    return ENTITIES[e] ?? m;
  });
}
export function htmlToText(html) {
  let s = html.replace(/<(script|style|noscript|svg|nav|footer|header|form|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const main = s.match(/<(article|main)[\s\S]*?<\/\1>/i);
  if (main && main[0].length > 1500) s = main[0];
  s = s.replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section)[^>]*>/gi, "\n").replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<[^>]+>/g, " ");
  return decode(s).replace(/[ \t ]+/g, " ").replace(/\n\s*\n\s*/g, "\n\n").trim();
}

// ---------------------------------------------------------------- Websuche
// Nur offizielle Such-Schnittstellen: DuckDuckGo blockt automatische Abfragen (Stand 07.12.2026).
export const SEARCH_PROVIDERS = {
  tavily: {label: "Tavily (empfohlen, Standard in vielen KI-Agenten)", needs: "key", help: "Schlüssel unter app.tavily.com nach der Anmeldung (kostenloses Monatskontingent). Beginnt mit „tvly-“."},
  ollama: {label: "Ollama Web Search", needs: "key", help: "Schlüssel unter ollama.com → Settings → API Keys (kostenloses Kontingent)."},
  brave: {label: "Brave Search API", needs: "key", help: "Schlüssel unter api-dashboard.search.brave.com (kostenloses Kontingent)."},
  searxng: {label: "Eigene SearXNG-Instanz", needs: "url", help: "Adresse deiner SearXNG-Instanz mit aktiviertem JSON-Format, z. B. http://127.0.0.1:8888."},
};

export async function webSearch(query, cfg, max = 8) {
  const s = cfg.search || {};
  const provider = s.provider || "";
  if (!SEARCH_PROVIDERS[provider]) throw new Error("Websuche ist noch nicht eingerichtet: in den Einstellungen einen Suchdienst wählen.");
  if (SEARCH_PROVIDERS[provider].needs === "key" && !s.key) throw new Error(`Für ${SEARCH_PROVIDERS[provider].label} fehlt der API-Schlüssel in den Einstellungen.`);
  const timeout = AbortSignal.timeout(15000);
  let r, data;
  if (provider === "tavily") {
    r = await fetch("https://api.tavily.com/search", {method: "POST", signal: timeout,
      headers: {"Authorization": "Bearer " + s.key, "Content-Type": "application/json"},
      body: JSON.stringify({query, max_results: max, search_depth: "basic"})});
    data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Tavily: ${(data.detail && (data.detail.error || data.detail)) || data.error || r.status}`);
    return (data.results || []).slice(0, max).map(x => ({title: x.title, url: x.url, snippet: (x.content || "").slice(0, 400)}));
  }
  if (provider === "ollama") {
    r = await fetch("https://ollama.com/api/web_search", {method: "POST", signal: timeout,
      headers: {"Authorization": "Bearer " + s.key, "Content-Type": "application/json"}, body: JSON.stringify({query, max_results: max})});
    data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Ollama Web Search: ${data.error || r.status}`);
    return (data.results || []).slice(0, max).map(x => ({title: x.title, url: x.url, snippet: (x.content || "").slice(0, 400)}));
  }
  if (provider === "brave") {
    r = await fetch("https://api.search.brave.com/res/v1/web/search?count=" + max + "&q=" + encodeURIComponent(query), {signal: timeout,
      headers: {"X-Subscription-Token": s.key, "Accept": "application/json"}});
    data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Brave Search: ${(data.error && data.error.detail) || r.status}`);
    return ((data.web && data.web.results) || []).slice(0, max).map(x => ({title: htmlToText(x.title || ""), url: x.url, snippet: htmlToText(x.description || "")}));
  }
  if (provider === "searxng") {
    if (!s.url) throw new Error("Für SearXNG fehlt die Adresse in den Einstellungen.");
    r = await fetch(s.url.replace(/\/+$/, "") + "/search?format=json&q=" + encodeURIComponent(query), {signal: timeout, headers: {"Accept": "application/json"}});
    data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`SearXNG antwortet mit ${r.status} (JSON-Format in settings.yml aktiviert?)`);
    return (data.results || []).slice(0, max).map(x => ({title: x.title, url: x.url, snippet: (x.content || "").slice(0, 400)}));
  }
}

// Keine Seiten im eigenen Netz öffnen lassen (Router, localhost, Ollama ...)
function privateHost(host) {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  if (net.isIP(h) === 4) {
    const [a, b] = h.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (net.isIP(h) === 6) return h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80");
  return false;
}

export async function fetchPage(url, maxChars = 12000) {
  let u;
  try { u = new URL(url); } catch { throw new Error("Ungültige Adresse: " + url); }
  if (!/^https?:$/.test(u.protocol)) throw new Error("Nur http/https-Seiten.");
  if (privateHost(u.hostname)) throw new Error("Seiten im eigenen Netzwerk werden nicht geöffnet.");
  const r = await fetch(u, {headers: {"User-Agent": UA, "Accept-Language": "de-DE,de;q=0.9,en;q=0.8"}, redirect: "follow", signal: AbortSignal.timeout(20000)});
  if (!r.ok) throw new Error(`Seite antwortet mit ${r.status}`);
  if (privateHost(new URL(r.url).hostname)) throw new Error("Weiterleitung ins eigene Netzwerk blockiert.");
  const type = r.headers.get("content-type") || "";
  if (!/text|html|json|xml/.test(type)) throw new Error(`Kein Text (${type || "unbekannter Typ"}).`);
  const body = (await r.text()).slice(0, 2_000_000);
  const title = (body.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const text = /html/.test(type) ? htmlToText(body) : body;
  return {url: r.url, title: title ? htmlToText(title) : "", text: text.slice(0, maxChars), truncated: text.length > maxChars};
}

// ---------------------------------------------------------------- Obsidian-Vault
export class Vault {
  constructor(root) { this.root = path.resolve(root); }

  /** Relativen Notizpfad sicher im Vault auflösen (kein ../ raus, nur .md). */
  resolve(rel, {mustBeMd = true} = {}) {
    if (typeof rel !== "string" || !rel.trim()) throw new Error("Kein Notizpfad angegeben.");
    let p = rel.trim().replace(/\\/g, "/").replace(/^\/+/, "");
    if (mustBeMd && !p.toLowerCase().endsWith(".md")) p += ".md";
    const abs = path.resolve(this.root, p);
    if (abs !== this.root && !abs.startsWith(this.root + path.sep)) throw new Error("Pfad liegt außerhalb des Vaults.");
    if (p.split("/").some(seg => seg.startsWith("."))) throw new Error("Versteckte Ordner (.obsidian usw.) sind gesperrt.");
    return {abs, rel: path.relative(this.root, abs).replace(/\\/g, "/")};
  }

  async files() {
    const out = [];
    const walk = async dir => {
      for (const e of await fs.readdir(dir, {withFileTypes: true})) {
        if (e.name.startsWith(".")) continue;
        const abs = path.join(dir, e.name);
        if (e.isDirectory()) await walk(abs);
        else if (e.name.toLowerCase().endsWith(".md")) out.push(abs);
      }
    };
    await walk(this.root);
    return out;
  }

  async list() {
    return (await this.files()).map(f => path.relative(this.root, f).replace(/\\/g, "/")).sort();
  }

  /** Einfache Volltextsuche: Treffer im Dateinamen zählen dreifach. */
  async search(query, max = 8) {
    const terms = String(query).toLowerCase().split(/[^\p{L}\p{N}_-]+/u).filter(t => t.length > 1);
    if (!terms.length) return [];
    const hits = [];
    for (const f of await this.files()) {
      const rel = path.relative(this.root, f).replace(/\\/g, "/");
      const text = await fs.readFile(f, "utf8").catch(() => "");
      const low = text.toLowerCase(), name = rel.toLowerCase();
      let score = 0;
      for (const t of terms) score += (name.split(t).length - 1) * 3 + Math.min(low.split(t).length - 1, 20);
      if (!score) continue;
      const i = Math.max(0, low.indexOf(terms.find(t => low.includes(t)) || terms[0]));
      const snippet = text.slice(Math.max(0, i - 120), i + 280).replace(/\s+/g, " ").trim();
      hits.push({path: rel, score, snippet});
    }
    return hits.sort((a, b) => b.score - a.score).slice(0, max);
  }

  async read(rel, maxChars = 20000) {
    const {abs, rel: r} = this.resolve(rel);
    const text = await fs.readFile(abs, "utf8").catch(() => { throw new Error(`Notiz nicht gefunden: ${r}`); });
    return {path: r, text: text.slice(0, maxChars), truncated: text.length > maxChars};
  }

  /** Neue Notiz anlegen. Gibt es die Datei schon, wird nichts überschrieben. */
  async create(rel, content) {
    const {abs, rel: r} = this.resolve(rel);
    await fs.mkdir(path.dirname(abs), {recursive: true});
    try {
      await fs.writeFile(abs, String(content ?? ""), {encoding: "utf8", flag: "wx"});
    } catch (e) {
      if (e.code === "EEXIST") throw new Error(`Die Notiz ${r} gibt es schon. Überschreiben ist nicht erlaubt, nur anhängen.`);
      throw e;
    }
    return {path: r, created: true};
  }

  /** Text unten an eine bestehende Notiz anhängen. */
  async append(rel, text) {
    const {abs, rel: r} = this.resolve(rel);
    await fs.access(abs).catch(() => { throw new Error(`Notiz nicht gefunden: ${r}. Zum Anlegen vault_create_note nehmen.`); });
    const old = await fs.readFile(abs, "utf8");
    await fs.appendFile(abs, (old.endsWith("\n") ? "\n" : "\n\n") + String(text ?? "").trim() + "\n", "utf8");
    return {path: r, appended: true};
  }
}

// ---------------------------------------------------------------- Werkzeug-Beschreibungen für das Modell
export const TOOL_SPECS = {
  web_search: {
    group: "web",
    description: "Sucht im Internet. Für aktuelle Infos, Fakten, Preise, Nachrichten. Gibt Titel, Link und Auszug zurück.",
    parameters: {type: "object", properties: {query: {type: "string", description: "Suchbegriffe"}}, required: ["query"]},
  },
  fetch_page: {
    group: "web",
    description: "Öffnet eine Webseite und gibt ihren Text zurück. Nach web_search nutzen, um einen Treffer genau zu lesen.",
    parameters: {type: "object", properties: {url: {type: "string", description: "Vollständige http(s)-Adresse"}}, required: ["url"]},
  },
  vault_search: {
    group: "vault",
    description: "Durchsucht die Obsidian-Notizen des Nutzers (Projekte, Wissen, Regeln) nach Stichworten. Gibt Pfade und Auszüge zurück.",
    parameters: {type: "object", properties: {query: {type: "string", description: "Stichworte"}}, required: ["query"]},
  },
  vault_list: {
    group: "vault",
    description: "Listet alle Notizen im Obsidian-Vault mit Pfad auf.",
    parameters: {type: "object", properties: {}},
  },
  vault_read: {
    group: "vault",
    description: "Liest eine Obsidian-Notiz komplett. Pfad relativ zum Vault, z. B. 'Projekte/Projekte/Humanizer.md'.",
    parameters: {type: "object", properties: {path: {type: "string"}}, required: ["path"]},
  },
  vault_create_note: {
    group: "vault",
    write: true,
    description: "Legt eine NEUE Notiz im Obsidian-Vault an (Markdown). Bestehende Notizen werden nie überschrieben. Nur benutzen, wenn der Nutzer das will.",
    parameters: {type: "object", properties: {path: {type: "string", description: "z. B. 'Projekte/Ideen/Neue Idee.md'"}, content: {type: "string"}}, required: ["path", "content"]},
  },
  vault_append: {
    group: "vault",
    write: true,
    description: "Hängt Text unten an eine bestehende Obsidian-Notiz an. Nur benutzen, wenn der Nutzer das will.",
    parameters: {type: "object", properties: {path: {type: "string"}, text: {type: "string"}}, required: ["path", "text"]},
  },
};

export function toolsFor({web, vault}) {
  return Object.entries(TOOL_SPECS)
    .filter(([, s]) => (s.group === "web" && web) || (s.group === "vault" && vault))
    .map(([name, s]) => ({type: "function", function: {name, description: s.description, parameters: s.parameters}}));
}

/** Führt einen Werkzeugaufruf aus. Ergebnis: {ok, data} oder {ok:false, error}. */
export async function runTool(name, args, {vault, allow, cfg}) {
  const spec = TOOL_SPECS[name];
  if (!spec) return {ok: false, error: `Unbekanntes Werkzeug ${name}`};
  if ((spec.group === "web" && !allow.web) || (spec.group === "vault" && !allow.vault)) return {ok: false, error: `${name} ist gerade ausgeschaltet.`};
  try {
    switch (name) {
      case "web_search": return {ok: true, data: await webSearch(args.query, cfg)};
      case "fetch_page": return {ok: true, data: await fetchPage(args.url)};
      case "vault_search": return {ok: true, data: await vault.search(args.query)};
      case "vault_list": return {ok: true, data: await vault.list()};
      case "vault_read": return {ok: true, data: await vault.read(args.path)};
      case "vault_create_note": return {ok: true, data: await vault.create(args.path, args.content)};
      case "vault_append": return {ok: true, data: await vault.append(args.path, args.text)};
    }
  } catch (e) {
    return {ok: false, error: e.message};
  }
}
