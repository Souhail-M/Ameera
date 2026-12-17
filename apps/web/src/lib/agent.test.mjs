// node --test apps/web/src/lib/agent.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { levelsFor, shapeResults, tokenOk } from "./agent.ts";

const hit = (id, sensitivity, extra = {}) => ({
  source_id: id, title: `T ${id}`, url: `https://u:p@example.org/${id}?k=secret#x`, kind: "url", sensitivity, text: "corps\ntexte", ...extra,
});
const hits = [hit("s", "secret"), hit("p", "private"), hit("n", "private", { url: null }), hit("o", "public"), hit("o", "public")];

test("mode A returns public sources only, once each", () => {
  const out = shapeResults(hits, "A");
  assert.deepEqual(out.map((r) => r.title), ["T o"]);
  assert.equal(out[0].snippet, "corps texte");
  assert.deepEqual(levelsFor("A"), ["public"]);
});

test("mode B adds private title and stripped link, never text, never secret, never link-less", () => {
  const out = shapeResults(hits, "B");
  assert.deepEqual(out.map((r) => r.title), ["T p", "T o"]);
  assert.equal(out[0].url, "https://example.org/p");
  assert.equal("snippet" in out[0], false);
  assert.deepEqual(levelsFor("B"), ["public", "private"]);
});

test("results are capped and non-http links dropped", () => {
  assert.equal(shapeResults(Array.from({ length: 9 }, (_, i) => hit(String(i), "public")), "A").length, 5);
  assert.equal(shapeResults([hit("j", "public", { url: "javascript:alert(1)" })], "A")[0].url, null);
});

test("token must be long, configured and exact", () => {
  const t = "a".repeat(40);
  assert.equal(tokenOk(`Bearer ${t}`, t), true);
  for (const [header, expected] of [[`Bearer ${t}x`, t], [t, t], [null, t], ["Bearer ", ""], ["Bearer abc", "abc"], [`Bearer ${t}`, undefined]])
    assert.equal(tokenOk(header, expected), false);
});
