// Prüft Vault-Regeln, HTML-zu-Text und den Markdown-Renderer – ohne Netz und ohne echten Vault.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {createRequire} from "node:module";
import {Vault, htmlToText, runTool, webSearch} from "../server/tools.js";
const Markdown = createRequire(import.meta.url)("../ui/markdown.js");

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("ok -", name); };

const dir = await fs.mkdtemp(path.join(os.tmpdir(), "hz-vault-"));
await fs.mkdir(path.join(dir, "Projekte"), {recursive: true});
await fs.mkdir(path.join(dir, ".obsidian"), {recursive: true});
await fs.writeFile(path.join(dir, "Projekte", "Humanizer.md"), "# Humanizer\nApp mit Gemma und Qwen.\n");
await fs.writeFile(path.join(dir, ".obsidian", "app.json"), "{}");
const v = new Vault(dir);

await test("Vault: suchen und lesen", async () => {
  const hits = await v.search("gemma");
  assert.equal(hits[0].path, "Projekte/Humanizer.md");
  assert.match((await v.read("Projekte/Humanizer")).text, /Gemma/);
  assert.deepEqual(await v.list(), ["Projekte/Humanizer.md"]);
});

await test("Vault: kein Weg nach draußen, keine versteckten Ordner", async () => {
  assert.throws(() => v.resolve("../geheim.md"), /außerhalb/);
  assert.throws(() => v.resolve("C:/Windows/win.md"), /außerhalb/);
  assert.throws(() => v.resolve(".obsidian/app.json"), /gesperrt/);
});

await test("Vault: anlegen ja, überschreiben nein, anhängen ja", async () => {
  await v.create("Ideen/Neu.md", "Erste Zeile");
  await assert.rejects(v.create("Projekte/Humanizer.md", "weg damit"), /gibt es schon/);
  assert.match(await fs.readFile(path.join(dir, "Projekte", "Humanizer.md"), "utf8"), /Gemma/);
  await v.append("Ideen/Neu", "Zweite Zeile");
  assert.equal(await fs.readFile(path.join(dir, "Ideen", "Neu.md"), "utf8"), "Erste Zeile\n\nZweite Zeile\n");
  await assert.rejects(v.append("Gibtsnicht.md", "x"), /nicht gefunden/);
});

await test("Werkzeuge: ausgeschaltete Gruppe wird nicht ausgeführt", async () => {
  const r = await runTool("vault_create_note", {path: "x.md", content: "x"}, {vault: v, allow: {web: true, vault: false}, cfg: {}});
  assert.equal(r.ok, false);
  await assert.rejects(fs.access(path.join(dir, "x.md")));
});

await test("Websuche ohne Einrichtung sagt klar, was fehlt", async () => {
  await assert.rejects(webSearch("test", {search: {provider: ""}}), /nicht eingerichtet/);
  await assert.rejects(webSearch("test", {search: {provider: "brave", key: ""}}), /Schlüssel/);
  await assert.rejects(webSearch("test", {search: {provider: "tavily", key: ""}}), /Schlüssel/);
});

await test("HTML zu Text", () => {
  const t = htmlToText("<html><script>alert(1)</script><nav>Menü</nav><p>Hallo &amp; Tsch&uuml;ss</p><ul><li>Eins</li></ul></html>");
  assert.match(t, /Hallo & Tschüss/);
  assert.match(t, /• Eins/);
  assert.doesNotMatch(t, /alert|Menü/);
});

await test("Markdown: escapen, Code, Tabelle, Links nur http(s)", () => {
  const h = Markdown.render("**fett** <img src=x onerror=alert(1)>\n\n```js\nlet a = 1 < 2;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[gut](https://x.de) [böse](javascript:alert(1))");
  assert.match(h, /<strong>fett<\/strong>/);
  assert.doesNotMatch(h, /<img/);
  assert.match(h, /1 &lt; 2/);
  assert.match(h, /<table>.*<td>1<\/td>/s);
  assert.match(h, /href="https:\/\/x.de"/);
  assert.doesNotMatch(h, /href="javascript/);
});

await fs.rm(dir, {recursive: true, force: true});
console.log(`${n} Tests bestanden`);
