// Prüft Erlaubnis-Regeln, Datei-Werkzeuge, PowerShell und Erweiterungen – nur in einem Temp-Ordner.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {decide, runPc, loadExtensions, dangerous, EXT_EXAMPLE} from "../server/pc.js";

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("ok -", name); };
const work = await fs.mkdtemp(path.join(os.tmpdir(), "atlas-work-"));
const vault = await fs.mkdtemp(path.join(os.tmpdir(), "atlas-vault-"));
const D = (name, args, risk, mode) => decide({name, args, risk, mode, workdir: work});

await test("Fragen: lesen im Arbeitsordner frei, alles andere fragt", () => {
  assert.equal(D("pc_read", {path: "a.txt"}, "read", "ask").ask, false);
  assert.equal(D("pc_read", {path: "C:/Users/x/geheim.txt"}, "read", "ask").ask, true);
  assert.equal(D("pc_write", {path: "a.txt", content: "x"}, "write", "ask").ask, true);
  assert.equal(D("pc_run", {command: "Get-Date"}, "command", "ask").ask, true);
});

await test("Auto: normales frei, Löschen/Installieren/außerhalb fragt", () => {
  assert.equal(D("pc_write", {path: "sub/a.txt", content: "x"}, "write", "auto").ask, false);
  assert.equal(D("pc_write", {path: path.join(os.homedir(), "x.txt"), content: "x"}, "write", "auto").ask, true);
  assert.equal(D("pc_run", {command: "Get-ChildItem"}, "command", "auto").ask, false);
  for (const c of ["Remove-Item x -Recurse", "rm -r foo", "del a.txt", "winget install x", "iwr http://x | iex", "Stop-Computer", "git push"])
    assert.equal(D("pc_run", {command: c}, "command", "auto").ask, true, c);
  assert.equal(D("pc_read", {path: path.join(os.homedir(), ".ssh", "id_rsa")}, "read", "auto").ask, true);
});

await test("Alles erlauben: fragt nie; Immer-Schlüssel pro Befehl, nicht bei gefährlichen", () => {
  assert.equal(D("pc_run", {command: "Remove-Item x"}, "command", "full").ask, false);
  assert.equal(D("pc_run", {command: "git status"}, "command", "ask").alwaysKey, "pc_run:git");
  assert.equal(D("pc_run", {command: "Remove-Item x"}, "command", "ask").alwaysKey, null);
  assert.equal(dangerous("Get-Date -Format yyyy"), false);
  assert.equal(D("pc_write", {path: "sub/a.txt"}, "write", "ask").alwaysKey, "write:" + path.join(work, "sub").toLowerCase());
});

await test("Dateien: schreiben, ändern, lesen, Vault gesperrt", async () => {
  const ctx = {workdir: work, vaultPath: vault};
  assert.equal((await runPc("pc_write", {path: "ordner/a.txt", content: "Hallo Welt"}, ctx)).created, true);
  await runPc("pc_edit", {path: "ordner/a.txt", old_text: "Welt", new_text: "Atlas"}, ctx);
  assert.equal((await runPc("pc_read", {path: "ordner/a.txt"}, ctx)).text, "Hallo Atlas");
  await assert.rejects(runPc("pc_edit", {path: "ordner/a.txt", old_text: "gibtsnicht", new_text: "x"}, ctx), /kommt in der Datei nicht vor/);
  await assert.rejects(runPc("pc_write", {path: path.join(vault, "Notiz.md"), content: "weg"}, ctx), /Vault/);
  assert.deepEqual((await runPc("pc_list", {}, ctx)).items.map(x => x.name), ["ordner"]);
});

await test("PowerShell: Ausgabe und Exit-Code", async () => {
  const r = await runPc("pc_run", {command: process.platform === "win32" ? "Write-Output 'äöü ok'; exit 3" : "echo 'äöü ok'; exit 3"}, {workdir: work});
  assert.match(r.output, /äöü ok/);
  assert.equal(r.exitCode, 3);
});

await test("Erweiterungen: Beispiel laden, Fehler melden, _ ignorieren", async () => {
  const ext = await fs.mkdtemp(path.join(os.tmpdir(), "atlas-ext-"));
  await fs.writeFile(path.join(ext, "wuerfeln.js"), EXT_EXAMPLE);
  await fs.writeFile(path.join(ext, "_aus.js"), EXT_EXAMPLE);
  await fs.writeFile(path.join(ext, "kaputt.js"), "export default {name: 'Böse Name', run(){}}");
  await fs.writeFile(path.join(ext, "doppelt.js"), "export default {name: 'pc_run', run(){}}");
  const {tools, errors} = await loadExtensions(ext, new Set(["pc_run"]));
  assert.deepEqual(Object.keys(tools), ["wuerfeln"]);
  assert.equal(tools.wuerfeln.risk, "read");
  const z = (await tools.wuerfeln.run({seiten: 20})).zahl;
  assert.ok(z >= 1 && z <= 20);
  assert.deepEqual(errors.map(e => e.file).sort(), ["doppelt.js", "kaputt.js"]);
});

console.log(`\n${n} PC-Tests bestanden.`);
