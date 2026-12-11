// Prüft den Humanizer-Kern ohne Modell: node tests/core.test.mjs
import {createRequire} from "node:module";
import assert from "node:assert/strict";
const Core = createRequire(import.meta.url)("../ui/core.js");

let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log("ok -", name); };

await test("Kommas im Deutschen", () => {
  const cases = {
    "Es ist klar dass man aufpassen muss.": "Es ist klar, dass man aufpassen muss.",
    "Selbst wenn man weit weg ist, geht es.": "Selbst wenn man weit weg ist, geht es.",
    "Man kann chatten auch wenn man müde ist.": "Man kann chatten, auch wenn man müde ist.",
    "So kann man lernen ohne dass Risiken entstehen.": "So kann man lernen, ohne dass Risiken entstehen.",
    "Er tut als ob er schläft.": "Er tut, als ob er schläft.",
    "Die Technik macht vieles möglich aber sie hat Nachteile.": "Die Technik macht vieles möglich, aber sie hat Nachteile.",
    "Gleichzeitig gibt es aber auch Probleme.": "Gleichzeitig gibt es aber auch Probleme.",
    "Das war aber gut.": "Das war aber gut.",
    "Man muss damit umgehen, weil es sonst schiefgeht.": "Man muss damit umgehen, weil es sonst schiefgeht.",
  };
  for (const [inp, want] of Object.entries(cases)) assert.equal(Core.fixCommasDe(inp), want);
});

await test("KI-Text bekommt hohen Wert, lockerer Text niedrigen", () => {
  const ai = "In today's fast-paced digital world, social media plays a crucial role in shaping how young people communicate. " +
    "Moreover, platforms like TikTok and Instagram have fundamentally transformed the landscape of entertainment, education, and self-expression. " +
    "It is important to note that around 95% of teenagers use at least one platform daily. Furthermore, these tools foster connection — yet " +
    "they can also lead to anxiety, comparison, and reduced attention spans. In conclusion, a balanced approach is paramount.";
  const human = "Social media's everywhere now. Kids use it all the time. TikTok and Instagram changed how people watch shows and learn stuff, " +
    "and honestly most of them don't even notice how much. Nearly everyone under 18 checks at least one app every day. But it isn't all easy.";
  assert.ok(Core.analyze(ai).score >= 70, "KI-Text " + Core.analyze(ai).score);
  assert.ok(Core.analyze(human).score <= 35, "Mensch " + Core.analyze(human).score);
});

await test("Aufräumen ersetzt KI-Wörter und Gedankenstriche", () => {
  assert.equal(Core.clean("Moreover, this is crucial — really."), "Plus, this is important, really.");
  assert.equal(Core.clean("Darüber hinaus ist das essenziell."), "Außerdem ist das wichtig.");
});

await test("Wiederholungen fliegen raus", () => {
  const t = "Die Tools helfen bei der Arbeit und geben Ideen. Aber man muss aufpassen. Die Tools helfen bei der Arbeit und geben viele Ideen.";
  assert.equal(Core.dedupe(t), "Die Tools helfen bei der Arbeit und geben Ideen. Aber man muss aufpassen.");
});

await test("Aufgeblähte Kurztexte werden gekürzt, Zahlen bleiben", () => {
  const orig = "Bewegung ist gut. Bereits 30 Minuten am Tag senken das Risiko.";
  const cand = "Sport ist gut. Studien zeigen das. Ein Spaziergang reicht. Viele tun zu wenig. So wird man gesünder. Am Ende helfen 30 Minuten täglich.";
  const out = Core.trimPadding(cand, orig);
  assert.ok(Core.sentences(out).length <= 5);
  assert.ok(out.includes("30"));
});

await test("Englische Einsprengsel im Deutschen", () => {
  assert.deepEqual(Core.fixEnglishInGerman("Man vergisst sometimes wichtige Sachen. Das ist really gut."),
    {text: "Man vergisst manchmal wichtige Sachen. Das ist wirklich gut.", left: 0});
  assert.equal(Core.fixEnglishInGerman("Das ist the Problem.").left, 1);
  assert.equal(Core.fixEnglishInGerman("Die Sometimes-App").text, "Die Manchmal-App"); // Bindestrich zählt als Wortgrenze
});

await test("Gute Absätze werden standardmäßig trotzdem umgeschrieben", async () => {
  const text = "Ich war gestern im Kino, und ehrlich gesagt war der Film ziemlich langweilig. Popcorn gab's auch nicht. " +
    "Danach sind wir noch was essen gegangen, weil alle Hunger hatten und keiner nach Hause wollte.";
  let calls = 0;
  const fake = {generate: async () => { calls++; return text; }};
  await Core.humanize({text, model: "x", passes: 1}, fake, () => {});
  assert.equal(calls, 1);
  calls = 0;
  await Core.humanize({text, model: "x", passes: 1, keepGood: true}, fake, () => {});
  assert.equal(calls, 0);
});

await test("Umschreib-Schleife mit Attrappe statt Modell", async () => {
  const fake = {generate: async () => "Kurz gesagt hilft KI vielen. 70 % nutzen sie schon für die Schule, und das merkt man im Alltag ziemlich deutlich."};
  const events = [];
  await Core.humanize({text: "Darüber hinaus spielt KI eine entscheidende Rolle. Bereits 70 % der Jugendlichen nutzen sie.", model: "x", passes: 1},
    fake, e => events.push(e));
  const done = events.at(-1);
  assert.equal(done.type, "done");
  assert.deepEqual(done.missing_numbers, []);
});

console.log(`${n} Tests bestanden`);
