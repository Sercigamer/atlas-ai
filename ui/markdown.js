/* Kleiner, sicherer Markdown-Renderer: erst alles escapen, dann Formatierung einsetzen.
   Kann Überschriften, Listen (auch verschachtelt über Einrückung), Code-Blöcke, Tabellen,
   Zitate, Links, fett/kursiv/durchgestrichen, Inline-Code und Trennlinien. */
(function (root) {
  "use strict";
  const esc = s => String(s).replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));

  function inline(t) {
    const codes = [];
    t = t.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(`<code>${c}</code>`); return `\u0001${codes.length - 1}\u0001`; });
    // Links [Text](url) – nur http(s)
    t = t.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, txt, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${txt}</a>`);
    // nackte Adressen
    t = t.replace(/(^|[\s(])(https?:\/\/[^\s<)]+[^\s<).,;:!?'"])/g, (_, pre, url) => `${pre}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
    t = t.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/__([^_\n]+)__/g, "<strong>$1</strong>")
      .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, "$1<em>$2</em>").replace(/(^|[^_\w])_([^_\n]+)_(?!\w)/g, "$1<em>$2</em>")
      .replace(/~~([^~\n]+)~~/g, "<del>$1</del>");
    return t.replace(/\u0001(\d+)\u0001/g, (_, i) => codes[i]);
  }

  function table(lines) {
    const cells = l => l.trim().replace(/^\||\|$/g, "").split("|").map(c => inline(c.trim()));
    const head = cells(lines[0]);
    const rows = lines.slice(2).map(cells);
    return `<table><thead><tr>${head.map(c => `<th>${c}</th>`).join("")}</tr></thead><tbody>` +
      rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("") + "</tbody></table>";
  }

  function render(src) {
    const blocks = [];
    let s = esc(String(src || "").replace(/\r\n/g, "\n"));
    // Code-Blöcke zuerst herausnehmen (auch einen noch offenen am Ende beim Streamen)
    s = s.replace(/```([\w+#.-]*)[^\n]*\n([\s\S]*?)(```|$)/g, (_, lang, code) => {
      blocks.push(`<div class="codebox"><div class="bar">${lang || "code"}<button data-copy>Kopieren</button></div><pre><code>${code.replace(/\n$/, "")}</code></pre></div>`);
      return `\n\u0000${blocks.length - 1}\u0000\n`;
    });
    const lines = s.split("\n"), out = [];
    let para = [], list = null; // list: {type, items:[], indent}
    const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join("<br>")}</p>`); para = []; } };
    const flushList = () => {
      if (!list) return;
      out.push(`<${list.type}>${list.items.map(it => `<li>${inline(it.text)}${it.sub.length ? `<${it.subType}>${it.sub.map(x => `<li>${inline(x)}</li>`).join("")}</${it.subType}>` : ""}</li>`).join("")}</${list.type}>`);
      list = null;
    };
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      let m;
      if (/^\u0000\d+\u0000$/.test(line.trim())) { flushPara(); flushList(); out.push(line.trim()); continue; }
      if (!line.trim()) { flushPara(); flushList(); continue; }
      if ((m = line.match(/^(#{1,4})\s+(.*)/))) { flushPara(); flushList(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); continue; }
      if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flushPara(); flushList(); out.push("<hr>"); continue; }
      if (/^\s*\|.*\|\s*$/.test(line) && lines[i + 1] && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1])) {
        flushPara(); flushList();
        const tl = [line, lines[i + 1]]; i += 2;
        while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) tl.push(lines[i++]);
        i--; out.push(table(tl)); continue;
      }
      if ((m = line.match(/^&gt;\s?(.*)/))) { flushPara(); flushList(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); continue; }
      if ((m = line.match(/^(\s*)([-*+•]|\d+[.)])\s+(.*)/))) {
        flushPara();
        const indent = m[1].length, type = /\d/.test(m[2]) ? "ol" : "ul";
        if (list && indent > list.indent && list.items.length) {
          const it = list.items[list.items.length - 1]; it.sub.push(m[3]); it.subType = type; continue;
        }
        if (!list || list.type !== type) { flushList(); list = {type, items: [], indent}; }
        list.items.push({text: m[3], sub: [], subType: "ul"});
        continue;
      }
      if (list && /^\s{2,}\S/.test(line)) { list.items[list.items.length - 1].text += " " + line.trim(); continue; }
      flushList(); para.push(line);
    }
    flushPara(); flushList();
    return out.join("\n").replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i]);
  }

  root.Markdown = {render, esc};
  if (typeof module !== "undefined" && module.exports) module.exports = root.Markdown;
})(typeof window !== "undefined" ? window : globalThis);
