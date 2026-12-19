// node --test apps/web/src/lib/list.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { LIST_MAX, parseList, toMarkdown } from "./list.ts";

const FLAT = `1. UI & MOTION  Superdesign — AI design agent inside your editor.     https://github.com/superdesigndev/superdesign beUI — Animated React components you can copy and own.       Traduire avec DeepL https://github.com/starc007/ui-components Animated Icons — Beautiful animated icons for your interfaces.     https://github.com/pqoqubbw/icons itshover — 263 icons with hover animations.     https://github.com/itshover/itshover  2. TYPOGRAPHY  Maple Mono — Rounded monospace font with ligatures.     https://github.com/subframe7536/maple-font Recursive — A variable font for code and interfaces.     https://github.com/arrowtype/recursive 0xProto — A programming font built for readability.     https://github.com/0xType/0xProto  3. COLOR & VISUALS  Pastel — Generate and manipulate color palettes from your terminal.     https://github.com/sharkdp/pastel Pattern Craft — Create custom visual patterns.     https://github.com/megh-bari/pattern-craft Fluent Emoji — Microsoft’s expressive emoji collection.     https://github.com/microsoft/fluentui-emoji CSS Doodle — Create generative art and backgrounds with CSS.     https://github.com/css-doodle/css-doodle  4. SCREENSHOT & EXPORT  SnapDOM — Capture any DOM element as an image or other formats.     https://github.com/zumerlab/snapdom  Sketch → Design → Animate → Polish → Ship.  Don’t let Astra settle for generic AI-looking interfaces.`;
const brief = (text) => parseList(text).items.map((i) => [i.section, i.title, i.note]);

const EXPECTED = [
  ["UI & MOTION", "Superdesign", "AI design agent inside your editor."],
  ["UI & MOTION", "beUI", "Animated React components you can copy and own."],
  ["UI & MOTION", "Animated Icons", "Beautiful animated icons for your interfaces."],
  ["UI & MOTION", "itshover", "263 icons with hover animations."],
  ["TYPOGRAPHY", "Maple Mono", "Rounded monospace font with ligatures."],
  ["TYPOGRAPHY", "Recursive", "A variable font for code and interfaces."],
  ["TYPOGRAPHY", "0xProto", "A programming font built for readability."],
  ["COLOR & VISUALS", "Pastel", "Generate and manipulate color palettes from your terminal."],
  ["COLOR & VISUALS", "Pattern Craft", "Create custom visual patterns."],
  ["COLOR & VISUALS", "Fluent Emoji", "Microsoft’s expressive emoji collection."],
  ["COLOR & VISUALS", "CSS Doodle", "Create generative art and backgrounds with CSS."],
  ["SCREENSHOT & EXPORT", "SnapDOM", "Capture any DOM element as an image or other formats."],
];

test("a post flattened on one line is split by section, without the DeepL button", () => {
  assert.deepEqual(brief(FLAT), EXPECTED);
});

test("the same post with its line breaks gives the same items", () => {
  const lines = FLAT.replace(/(https:\S+) +/g, "$1\n\n").replace(/ {2,}/g, "\n\n");
  assert.deepEqual(brief(lines), EXPECTED);
});

test("Markdown links, trailing descriptions and bare links", () => {
  assert.deepEqual(brief("## Tools - dev\n- [Foo](https://foo.dev) — Does foo.\n- [Bar](https://bar.dev)\n\nFonts:\nhttps://www.baz.dev/x: A font.\nhttps://github.com/o/repo"), [
    ["Tools - dev", "Foo", "Does foo."], ["Tools - dev", "Bar", ""], ["Tools - dev", "Fonts", "A font."], ["Tools - dev", "repo", ""],
  ]);
});

test("numbered items are items, not sections", () => {
  assert.deepEqual(brief("My ten repos\n\n1. Foo\nDoes foo\nhttps://foo.dev\n2. Bar\nhttps://bar.dev"), [["", "Foo", "Does foo"], ["", "Bar", ""]]);
});

test("bookmarks export keeps folder and title", () => {
  assert.deepEqual(brief('<H3 ADD_DATE="1">Design</H3><DT><A HREF="https://a.dev/?x=1&amp;y=2" ICON="data:x">A &amp; B</A>'), [["Design", "A & B", ""]]);
  assert.equal(parseList('<a href="https://a.dev/?x=1&amp;y=2">A</a>').items[0].url, "https://a.dev/?x=1&y=2");
});

test("duplicates are merged, the cap is reported, text without links gives nothing", () => {
  assert.equal(parseList("https://a.dev https://a.dev.").items.length, 1);
  const many = parseList(Array.from({ length: LIST_MAX + 3 }, (_, i) => `https://a.dev/${i}`).join("\n"));
  assert.deepEqual([many.items.length, many.dropped], [LIST_MAX, 3]);
  assert.deepEqual(parseList("just a note"), { items: [], dropped: 0 });
});

test("Markdown export can be pasted back", () => {
  const { items } = parseList(FLAT);
  assert.deepEqual(parseList(toMarkdown("Design", items)).items, items);
});
