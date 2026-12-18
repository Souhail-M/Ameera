// node --test apps/web/src/lib/audit.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { pct, recurringProblems, totals } from "./audit.ts";

const adv = (problem, source_id, what) => ({
  problem, type: "pratique", what, why: "w", gain: "g", quote: "q", source_id, source_title: source_id, source_url: null,
});
const pb = (code, origine = "mesure") => ({ code, titre: code, preuve: `preuve ${code}`, pourquoi: "p", origine });
const session = (id, metrics, problems = [], advice = [], outcome = "atteint") => ({
  id, project: "p", session_date: null, title: `S${id}`, metrics, objective: null, approach: null, outcome, problems, advice,
});

const sessions = [
  session("1", { messages_utilisateur: 10, messages_de_correction: 2, appels_outils: 100, erreurs_outils: 5, outils_en_echec: { edit: 4, bash: 1 } },
    [pb("edit_rate"), pb("signale_1", "modele")], [adv("edit_rate", "a", "x"), adv("signale_1", "b", "y")]),
  session("2", { messages_utilisateur: 5, appels_outils: 50, erreurs_outils: 3, outils_en_echec: { edit: 3 } },
    [pb("edit_rate"), pb("boucle")], [adv("edit_rate", "a", "z"), adv("edit_rate", "c", "w")], null),
  session("3", {}),
];

test("totals add metrics, tolerate missing keys and rank failing tools", () => {
  const t = totals(sessions);
  assert.deepEqual([t.sessions, t.messages, t.corrections, t.tools, t.toolErrors, t.advice], [3, 15, 2, 150, 8, 4]);
  assert.deepEqual(t.topFailing, [["edit", 7], ["bash", 1]]);
  assert.deepEqual(t.outcomes, { atteint: 2, incertain: 1 });
  assert.equal(pct(1, 3), 33);
  assert.equal(pct(1, 0), 0);
});

test("measured problems are counted across sessions with one advice per source", () => {
  const r = recurringProblems(sessions);
  assert.deepEqual(r.map((p) => [p.code, p.sessions.length, p.advice.map((a) => a.what)]), [
    ["edit_rate", 2, ["x", "w"]],
    ["boucle", 1, []],
  ]);
  assert.equal(r[0].sessions[1].preuve, "preuve edit_rate");
});
