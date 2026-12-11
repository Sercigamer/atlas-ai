/* Humanizer-Kern: Bewertung, Aufräumen und Umschreib-Schleife.
   Ollama selbst wird über `ollama.generate(model, prompt, temperature)` angesprochen,
   das die App (Tauri) oder ein Test bereitstellt. */
(function (root) {
  "use strict";
  const L = "\\p{L}"; // Buchstabe inkl. Umlaute
  const W = "[\\p{L}\\p{N}_]"; // Wortzeichen wie Pythons \w

  const TELLS_EN = {
    delve: "dig", delves: "digs", delving: "digging", crucial: "important",
    pivotal: "key", furthermore: "also", moreover: "plus", additionally: "also",
    utilize: "use", utilizes: "uses", utilizing: "using", leverage: "use",
    leveraging: "using", seamless: "smooth", seamlessly: "smoothly",
    robust: "solid", tapestry: "mix", realm: "world", landscape: "scene",
    foster: "build", fostering: "building", intricate: "complex",
    multifaceted: "complicated", showcase: "show", showcases: "shows",
    underscore: "show", underscores: "shows", paramount: "very important",
    vibrant: "lively", meticulous: "careful", meticulously: "carefully",
    embark: "start", endeavor: "effort", comprehensive: "full",
    notably: "especially", consequently: "so", nevertheless: "still",
    ultimately: "in the end", elevate: "raise", harness: "use",
    testament: "proof", navigate: "handle", navigating: "handling",
  };
  const TELL_PHRASES_EN = [
    "in today'?s (fast-paced |digital |modern )?world,?\\s*", "it is important to note that\\s*",
    "it'?s worth noting that\\s*", "in conclusion,?\\s*", "overall,\\s*", "in summary,?\\s*",
    "plays a (crucial|vital|key|pivotal) role in", "a testament to", "when it comes to",
  ];
  const TELLS_DE = {
    "darüber hinaus": "außerdem", zudem: "auch", ferner: "außerdem",
    "maßgeblich": "stark", essenziell: "wichtig", essentiell: "wichtig",
    vielschichtig: "kompliziert", nahtlos: "glatt", umfassend: "gründlich",
    "unerlässlich": "nötig", fungiert: "dient", letztendlich: "am Ende",
    insbesondere: "vor allem", folglich: "also", nichtsdestotrotz: "trotzdem",
  };
  const TELL_PHRASES_DE = [
    "in der heutigen (schnelllebigen |digitalen |modernen )?welt,?\\s*", "es ist wichtig zu beachten,? dass\\s*",
    "zusammenfassend (lässt sich sagen|kann man sagen),? dass\\s*", "abschließend lässt sich sagen,? dass\\s*",
    "spielt eine (entscheidende|zentrale|wichtige) rolle", "nicht zuletzt",
    "es ist (wichtig|entscheidend),? zu (wissen|verstehen)",
  ];
  const ALL_TELL_WORDS = new Set([...Object.keys(TELLS_EN), ...Object.keys(TELLS_DE)]);
  const ALL_TELL_PHRASES = [...TELL_PHRASES_EN, ...TELL_PHRASES_DE];

  const sentences = t => t.trim().split(/(?<=[.!?])\s+/).filter(s => s.split(/\s+/).filter(Boolean).length > 0);
  const wordCount = s => s.split(/\s+/).filter(Boolean).length;
  const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
  const pstdev = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };
  const clamp = v => Math.max(0, Math.min(1, v));
  const count = (s, sub) => s.split(sub).length - 1;

  function isGerman(text) {
    const t = " " + text.toLowerCase() + " ";
    const de = [" der ", " die ", " und ", " ist ", " nicht ", " das ", " ich "].reduce((n, w) => n + count(t, w), 0);
    const en = [" the ", " and ", " is ", " not ", " that ", " i ", " you "].reduce((n, w) => n + count(t, w), 0);
    return de > en;
  }

  /** Heuristischer Wert 0-100 (hoch = wirkt nach KI). Kein echter Detektor. */
  function analyze(text) {
    const sents = sentences(text);
    const words = text.toLowerCase().match(new RegExp(`[${L}\\p{N}_'-]+`, "gu")) || [];
    if (words.length < 8 || !sents.length) return {score: 0, details: {}, hits: []};
    const lens = sents.map(wordCount);
    const m = mean(lens);
    const cv = m ? pstdev(lens) / m : 0;
    const low = text.toLowerCase();
    const hits = words.filter(w => ALL_TELL_WORDS.has(w));
    for (const p of ALL_TELL_PHRASES) for (const x of low.matchAll(new RegExp(p, "gu"))) hits.push(x[0].trim());
    const tellDensity = hits.length / words.length * 100;
    const dashes = count(text, "—") + count(text, " – ");
    const triads = (low.match(new RegExp(`(?<!${W})${W}+, ${W}+,? (and|und) ${W}+`, "gu")) || []).length;
    const contractions = !isGerman(text)
      ? (low.match(/\b\w+['’](s|re|ve|ll|d|t|m)\b/g) || []).length
      : (low.match(new RegExp(`(?<!${L})(gibt's|geht's|hab|is'|nich|mal|halt|eben|ja|doch)(?!${L})`, "gu")) || []).length;
    const vocab = new Set(words).size / words.length;

    const sBurst = clamp((0.55 - cv) / 0.4);
    const sTells = clamp(tellDensity / 2.0);
    const sDash = clamp(dashes / Math.max(1, sents.length) * 2);
    const sTriad = clamp(triads / Math.max(1, sents.length) * 3);
    const sCasual = clamp(1 - contractions / Math.max(1, sents.length) * 1.5);
    const sLen = m > 14 ? Math.min(1, (m - 14) / 14) : m < 9 ? Math.min(1, (9 - m) / 3) : 0;
    const score = 100 * (0.30 * sBurst + 0.25 * sTells + 0.12 * sDash + 0.10 * sTriad + 0.13 * sCasual + 0.10 * sLen);
    return {
      score: Math.round(score),
      details: {
        "Satzlängen-Mix": Math.round((1 - sBurst) * 100),
        "KI-Wörter": hits.length,
        "Gedankenstriche": dashes,
        "Dreier-Listen": triads,
        "Ø Satzlänge": Math.round(m * 10) / 10,
        "Wortvielfalt": Math.round(vocab * 100),
      },
      hits: [...new Set(hits)].sort(),
    };
  }

  const cap = (orig, rep) => orig[0] === orig[0].toUpperCase() && orig[0] !== orig[0].toLowerCase()
    ? rep[0].toUpperCase() + rep.slice(1) : rep;

  /** Entfernt typische KI-Merkmale per Regel, ohne Modell. */
  function clean(text) {
    let out = text;
    for (const p of [...TELL_PHRASES_EN.slice(0, 6), ...TELL_PHRASES_DE.slice(0, 4)])
      out = out.replace(new RegExp(p, "giu"), "");
    out = out.replace(/\b[A-Za-z]+\b/g, w => TELLS_EN[w.toLowerCase()] ? cap(w, TELLS_EN[w.toLowerCase()]) : w);
    for (const [k, v] of Object.entries(TELLS_DE))
      out = out.replace(new RegExp(`(?<!${W})${k}(?!${W})`, "giu"), w => cap(w, v));
    out = out.replace(/\s*—\s*/g, ", ").replace(/\s+–\s+/g, ", ");
    out = out.replace(/(^|[.!?]\s+)([a-zäöü])/g, (_, a, b) => a + b.toUpperCase());
    return out.replace(/ {2,}/g, " ").replaceAll(" ,", ",").trim();
  }

  /* Englische Wörter, die qwen3:8b gern in deutsche Sätze mischt ("Man vergisst sometimes …").
     Nur Wörter, die es im Deutschen nicht gibt. */
  const EN_IN_DE = {
    sometimes: "manchmal", actually: "eigentlich", really: "wirklich", maybe: "vielleicht",
    probably: "wahrscheinlich", basically: "im Grunde", honestly: "ehrlich gesagt", anyway: "sowieso",
    though: "aber", however: "aber", obviously: "offensichtlich", especially: "besonders",
    usually: "meistens", always: "immer", never: "nie", often: "oft", because: "weil",
    stuff: "Zeug", things: "Sachen", pretty: "ziemlich", very: "sehr", important: "wichtig",
    the: null, and: null, with: null, but: null, just: null, like: null, you: null, they: null,
  };
  const EN_RE = new RegExp(`(?<!${W})(${Object.keys(EN_IN_DE).join("|")})(?!${W})`, "giu");

  /** Ersetzt bekannte englische Einsprengsel und zählt, was sich nicht sicher ersetzen lässt. */
  function fixEnglishInGerman(text) {
    let left = 0;
    const out = text.replace(EN_RE, w => {
      const rep = EN_IN_DE[w.toLowerCase()];
      if (rep == null) { left++; return w; }
      return cap(w, rep);
    });
    return {text: out, left};
  }

  /** Komma vor Nebensatz-Einleitern, die das 8B-Modell gern vergisst. */
  function fixCommasDe(text) {
    const wb = `(?<=[${L}\\p{N}_])`;
    let out = text.replace(new RegExp(`${wb}\\s+(ohne|statt|anstatt|so|als)\\s+(dass|ob)(?!${W})`, "gu"), ", $1 $2");
    out = out.replace(new RegExp(`${wb}\\s+(selbst|auch|nur|außer)\\s+wenn(?!${W})`, "gu"), ", $1 wenn");
    out = out.replace(new RegExp(`(?<!${W})(Selbst|Auch|Nur|Außer|Ohne|Statt|Anstatt|Als), (wenn|dass|ob)(?!${W})`, "gu"), "$1 $2");
    out = out.replace(new RegExp(`${wb}(?<!(?:^|[^${L}])(?:ohne|statt|anstatt|so|als|selbst|auch|nur|außer|Selbst|Auch|Nur))` +
      `\\s+(dass|weil|obwohl|wenn|ob)(?!${W})`, "gu"), ", $1");
    // "aber" nur, wenn danach ein neuer Satzteil kommt (nicht "das war aber gut", "gibt es aber auch")
    return out.replace(new RegExp(`${wb}\\s+aber\\s+(?=(ich|du|er|sie|wir|ihr|man|das|die|der|dann)(?!${W}))`, "gu"), ", aber ");
  }

  /** Wirft Sätze raus, die einen früheren fast wiederholen. */
  function dedupe(text) {
    const key = s => new Set((s.toLowerCase().match(new RegExp(`[${L}\\p{N}_]+`, "gu")) || []).filter(w => w.length > 3));
    const kept = [], seen = [];
    for (const s of sentences(text)) {
      const k = key(s);
      const dup = k.size && seen.some(o => {
        const inter = [...k].filter(w => o.has(w)).length;
        return inter / new Set([...k, ...o]).size > 0.5;
      });
      if (dup) continue;
      kept.push(s); seen.push(k);
    }
    return kept.join(" ");
  }

  const numbers = t => new Set(t.match(/\d+(?:[.,]\d+)?/g) || []);
  const minus = (a, b) => [...a].filter(x => !b.has(x));

  /** Kleine Modelle blähen kurze Texte auf: überzählige Sätze hinten abschneiden,
      aber keine Zahl aus dem Original verlieren. */
  function trimPadding(cand, original) {
    const src = sentences(original), out = sentences(cand);
    const limit = Math.ceil(src.length * 1.5) + 1;
    if (out.length <= limit) return cand;
    const keep = out.slice(0, limit);
    const need = numbers(original);
    for (const s of out.slice(limit)) {
      const missing = minus(need, numbers(keep.join(" ")));
      if (missing.length && [...numbers(s)].some(n => need.has(n))) keep.push(s);
    }
    return keep.join(" ");
  }

  function chunks(text, limit = 700) {
    const out = [];
    for (const p of text.split(/\n\s*\n/).map(x => x.trim()).filter(Boolean)) {
      if (p.length <= limit) { out.push(p); continue; }
      let buf = "";
      for (const s of sentences(p)) {
        if (buf && buf.length + s.length > limit) { out.push(buf.trim()); buf = ""; }
        buf += " " + s;
      }
      if (buf.trim()) out.push(buf.trim());
    }
    return out;
  }

  const STYLES = {
    natural: "a normal person writing naturally, clear but not polished",
    casual: "a relaxed person texting or posting online, very informal, a bit messy",
    essay: "a real student writing an essay by hand: correct, but with personal voice, " +
      "uneven sentences and the occasional slightly clumsy phrase",
    youtube: "a YouTuber reading a voice-over script out loud: punchy, spoken rhythm, short hooks",
    pro: "an experienced professional writing an email to a colleague: direct, no fluff",
  };

  function buildPrompt(text, style, strength, german) {
    const lang = german ? "German" : "the same language as the input";
    const nSent = Math.max(1, sentences(text).length), nWords = wordCount(text);
    let extra = "";
    if (german) extra += "- Use correct German commas: always a comma before dass, weil, wenn, aber, sonst, " +
      "ob, wie (in subordinate clauses) and between main clauses.\n" +
      "- Say every point only once. Never repeat a point in other words.\n";
    if (strength >= 2) extra += "- Restructure sentences heavily, merge some and split others.\n";
    if (strength >= 3) extra += "- Allow one sentence fragment and one slightly informal phrase.\n";
    return `/no_think
Rewrite the text below so it reads like it was written by ${STYLES[style] || STYLES.natural}.

Rules:
- Write in ${lang}.${german ? " Only German words, never mix in English words like \"sometimes\" or \"really\"." : ""}
- Keep every fact and name. Copy every number exactly as digits (e.g. 95%). Do not add new facts.
- The original has ${nSent} sentence(s) and ${nWords} words. Write ${nSent}-${nSent + 2} sentences and
  at most ${Math.floor(nWords * 1.3) + 5} words. Do not add new ideas, examples, studies or opinions that are not in it.
- Mix sentence lengths strongly: a few very short ones (3-6 words), but also long ones (20-30 words)
  joined with commas or "and/because/but". Not every sentence may be short. Never three similar-length
  sentences in a row.
- Use contractions and everyday words. Prefer simple verbs.
- No em dashes. No lists of three. No intro phrase and no summary sentence at the end.
- Never use: delve, crucial, pivotal, moreover, furthermore, additionally, tapestry, realm,
  landscape, seamless, robust, foster, showcase, underscore, testament, "in today's world",
  "it's important to note", "in conclusion", "darüber hinaus", "zudem", "essenziell", "maßgeblich".
- Do not start with "Sure" or explain anything. Output only the rewritten text.
${extra}
Text:
"""${text}"""`;
  }

  /** Säubert die Rohantwort des Modells (Denk-Blöcke, Anführungszeichen, "Hier ist…"). */
  function tidyResponse(out) {
    out = out.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
    out = out.replace(/^"+|"+$/g, "").trim();
    return out.replace(/^(Here'?s|Hier ist)[^\n]*:\s*\n/i, "");
  }

  /** Die Umschreib-Schleife. emit() bekommt dieselben Ereignisse wie früher der Python-Server. */
  async function humanize(req, ollama, emit) {
    const {text, model} = req;
    const style = req.style || "natural", strength = +(req.strength || 2);
    const passes = +(req.passes || 2), target = +(req.target || 35);
    const german = isGerman(text);
    const temp = {1: 0.8, 2: 0.95, 3: 1.1}[strength] || 0.95;
    const parts = chunks(text);
    emit({type: "start", chunks: parts.length, before: analyze(text)});
    const results = []; let unchanged = 0;
    for (const [i, part] of parts.entries()) {
      // Nur auf Wunsch: Absätze, die nach eigener Schätzung schon gut sind, nicht anfassen.
      // Standard aus, weil echte Detektoren (z. B. ZeroGPT) solche Absätze trotzdem markieren.
      if (req.keepGood && analyze(part).score <= target && wordCount(part) >= 8) {
        results.push(part); unchanged++;
        emit({type: "chunk", chunk: i, text: part});
        continue;
      }
      let best = null, bestScore = 999;
      for (let attempt = 0; attempt < passes; attempt++) {
        emit({type: "progress", chunk: i, attempt: attempt + 1, passes});
        const source = best === null || attempt % 2 === 0 ? part : best;
        const raw = tidyResponse(await ollama.generate(model, buildPrompt(source, style, strength, german), temp + 0.05 * attempt));
        let cand = dedupe(clean(raw));
        let englishLeft = 0;
        if (german) {
          const en = fixEnglishInGerman(cand);
          cand = fixCommasDe(en.text); englishLeft = en.left;
        }
        cand = trimPadding(cand, part);
        const missing = minus(numbers(part), numbers(cand));
        let sc = analyze(cand).score + 40 * missing.length + 30 * englishLeft;
        if (cand.length < part.length * 0.5) sc += 40;
        else if (cand.length > part.length * 1.3) sc += 50;
        if (sc < bestScore) { best = cand; bestScore = sc; }
        if (bestScore <= target) break;
      }
      results.push(best);
      emit({type: "chunk", chunk: i, text: best});
    }
    const final = results.join("\n\n");
    emit({type: "done", text: final, after: analyze(final),
      missing_numbers: minus(numbers(text), numbers(final)).sort(), unchanged, chunks: parts.length});
  }

  const Core = {analyze, clean, fixCommasDe, fixEnglishInGerman, dedupe, trimPadding, numbers, sentences, isGerman, chunks,
    buildPrompt, tidyResponse, humanize, STYLES};
  if (typeof module !== "undefined" && module.exports) module.exports = Core;
  root.Core = Core;
})(typeof window !== "undefined" ? window : globalThis);
