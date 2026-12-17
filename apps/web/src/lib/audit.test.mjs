// node --test apps/web/src/lib/audit.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { adviceBySource, pct, totals } from "./audit.ts";

const adv = (type, source_id, advice) => ({ type, advice, quote: "q", source_id, source_title: source_id, source_url: null });
const session = (id, metrics, advice = [], outcome = "atteint") => ({
  id, project: "p", session_date: null, title: `S${id}`, metrics, objective: null, outcome, difficulties: [], advice,
});

const sessions = [
  session("1", { messages_utilisateur: 10, messages_de_correction: 2, appels_outils: 100, erreurs_outils: 5, outils_en_echec: { edit: 4, bash: 1 } },
    [adv("skill", "a", "x"), adv("pratique", "b", "y")]),
  session("2", { messages_utilisateur: 5, appels_outils: 50, erreurs_outils: 3, outils_en_echec: { edit: 3 } },
    [adv("skill", "a", "z"), adv("skill", "a", "x"), adv("skill", "c", "w")], null),
  session("3", {}),
];

test("totals add metrics, tolerate missing keys and rank failing tools", () => {
  const t = totals(sessions);
  assert.deepEqual([t.sessions, t.messages, t.corrections, t.tools, t.toolErrors, t.advice], [3, 15, 2, 150, 8, 5]);
  assert.deepEqual(t.topFailing, [["edit", 7], ["bash", 1]]);
  assert.deepEqual(t.outcomes, { atteint: 2, incertain: 1 });
  assert.equal(pct(1, 3), 33);
  assert.equal(pct(1, 0), 0);
});

test("advice is grouped by source, deduplicated, most cited first", () => {
  const g = adviceBySource(sessions, "skill");
  assert.deepEqual(g.map((x) => [x.source_id, x.items.map((i) => i.advice)]), [["a", ["x", "z"]], ["c", ["w"]]]);
  assert.deepEqual(adviceBySource(sessions, "agent"), []);
});
