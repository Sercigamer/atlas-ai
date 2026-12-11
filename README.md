# Atlas

Ein KI-Harness für Windows im Stil von ChatGPT/Claude, der nur mit **lokalen Modellen über Ollama**
läuft. Komplett in JavaScript: ein kleiner Node-Server ohne Zusatzpakete plus eine Oberfläche im
eigenen App-Fenster. Nichts geht an fremde KI-Dienste.

## Installieren

1. **[Node.js](https://nodejs.org)** installieren (ab Version 20, „LTS“ nehmen).
2. **[Ollama](https://ollama.com/download)** installieren und ein Modell laden, z. B. in PowerShell:
   ```powershell
   ollama pull qwen3:8b
   ```
   Welches Modell passt, hängt von der Grafikkarte ab:

   | Grafikkarte (VRAM) | Modell |
   |---|---|
   | bis 6 GB | `qwen3:8b` |
   | 8 GB + 32 GB RAM | `gemma4:12b-it-qat` oder ein 30–35B-MoE-Modell wie `huihui_ai/Qwen4-abliterated:35b-a3b-UD-IQ3_S` |
   | 12 GB und mehr | größere Varianten derselben Modelle |

   Für Websuche, Vault und PC-Zugriff muss das Modell **Werkzeuge** können (Qwen 3/4, Gemma 4 können das).
3. Unter **[Releases](../../releases/latest)** die `Atlas-…zip` herunterladen und entpacken, z. B. nach `Dokumente\Atlas-App`.
4. Doppelklick auf **`Startmenue-Eintrag.bat`**: Danach findet die Windows-Suche „Atlas“.
5. Atlas starten (Windows-Suche oder Doppelklick auf `Atlas.vbs`).

Warnt Windows beim ersten Start, auf „Weitere Informationen“ → „Trotzdem ausführen“ klicken.

## Was Atlas kann

- **Chat** mit Verlauf, Suche in alten Chats, Markdown, Code-Blöcken und Tabellen.
- **Modell-Menü**: nur lokale Ollama-Modelle (Cloud-Modelle werden ausgeblendet).
- **Websuche** (Schalter): Das Modell sucht selbst im Internet und liest Seiten. Suchdienst in den
  Einstellungen wählen: Tavily (empfohlen, kostenloses Kontingent unter app.tavily.com), Ollama Web
  Search oder Brave Search (jeweils mit eigenem API-Schlüssel) oder eine eigene SearXNG-Instanz.
  Dabei gehen nur die Suchbegriffe an den Suchdienst.
- **Obsidian-Vault** (Schalter): Das Modell durchsucht und liest deine Notizen. Es darf neue Notizen
  anlegen und etwas anhängen, aber **nichts überschreiben oder löschen**.
- **PC** (Schalter): Das Modell arbeitet auf deinem PC – Dateien lesen, anlegen und ändern,
  PowerShell-Befehle ausführen. Dazu gibt es drei Modi, wie bei Claude:
  - **Fragen**: Vor jeder Änderung und jedem Befehl erscheint eine Karte mit *Erlauben*,
    *Immer erlauben (in diesem Chat)* und *Ablehnen* (optional mit Nachricht, was es stattdessen tun soll).
  - **Auto**: Normale Sachen im Arbeitsordner macht es selbst. Bei Löschen, Installieren,
    Downloads, Systemänderungen und allem außerhalb des Arbeitsordners fragt es trotzdem.
  - **Alles erlauben**: fragt nie. Nur benutzen, wenn du dem Modell voll vertraust.
- **Eigene Erweiterungen**: Jede `.js`-Datei in `%APPDATA%\Atlas\erweiterungen` wird ein Werkzeug für
  die KI (Anleitung und Beispiel liegen im Ordner). Du kannst Atlas auch einfach sagen:
  „Bau dir eine Erweiterung, die …“ – es schreibt sie selbst (mit deiner Erlaubnis).
- **Aussehen anpassen**: Name, Farbschema, Akzentfarbe und Schriftgröße in den Einstellungen,
  alles Weitere per eigenem CSS in `%APPDATA%\Atlas\eigenes.css` (oder Atlas bitten, es zu ändern).
- **Eigene Anweisungen**: Text, der in jedem Chat gilt („antworte kurz“, „ich programmiere Java“ …).
- **Nachdenken** (Schalter) für Modelle mit Denkmodus, **Bilder** anhängen für Modelle mit Bildverständnis.
- **Humanizer**: Texte menschlicher umschreiben (unter jeder Antwort, per `/humanize <Text>` oder im eigenen Reiter).

Einstellungen liegen in `%APPDATA%\Atlas\config.json`, Chats im Speicher des App-Fensters.

## Sicherheit

- Der Server hört nur auf `127.0.0.1` und nimmt API-Anfragen nur von der eigenen Oberfläche an
  (Host-, Origin- und eigener Header werden geprüft). Webseiten im Browser kommen nicht an Atlas heran.
- PC-Zugriff ist aus, bis du den Schalter einschaltest. Schlüssel-, Passwort- und Systemdateien
  fragen in den Modi „Fragen“ und „Auto“ immer nach. Der Obsidian-Vault ist für die PC-Werkzeuge gesperrt.
- Inhalte aus dem Internet können versuchen, das Modell zu Befehlen zu überreden. Darum bei
  eingeschalteter Websuche lieber „Fragen“ oder „Auto“ statt „Alles erlauben“ benutzen.
- Seiten im eigenen Netz (localhost, Router …) öffnet das Modell nicht.

## Aufbau

- `server/server.js` – HTTP-Server, Einstellungen, Schutz der API, Erlaubnis-Abfragen
- `server/agent.js` – Chat-Schleife mit Werkzeugaufrufen (Ollama `/api/chat` mit `tools`), Streaming
- `server/tools.js` – Websuche, Seiten lesen, Obsidian-Vault
- `server/pc.js` – PC-Werkzeuge, Erlaubnis-Regeln, Erweiterungen
- `ui/` – Oberfläche (`index.html`, `style.css`, `app.js`, `markdown.js`) und Humanizer-Kern `core.js`

```bash
npm test
```

Der **KI-Signal-Wert** im Humanizer ist eine grobe eigene Schätzung, kein echter Detektor.
