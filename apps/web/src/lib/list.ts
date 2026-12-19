/** Turns a pasted list (post, Markdown, bookmarks export) into items. Pure: runs in the browser for the live preview. */

export type ListItem = { url: string; title: string; note: string; section: string };
export const LIST_MAX = 200;
export const LIMITS = { title: 200, note: 1000, section: 80, name: 120, raw: 100_000 } as const;

const URL_RE = /https?:\/\/[^\s"'<>()\]]+/g;
// Buttons that browsers and extensions leave in copied posts.
const NOISE = /^(traduire avec deepl|translate with deepl|voir la traduction|show translation|translate post|afficher plus|show more)$/i;
const SEP = /\s+[—–-]\s+|\s*:\s+/;
const NUMBERED = /^\d{1,2}[.)]\s+(.+)$/;

const entities: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" };

/** Bookmarks export or copied HTML: keep links (as Markdown) and headings, drop the other tags. */
function fromHtml(text: string): string {
  if (!/<a\s[^>]*href=/i.test(text)) return text;
  return text
    .replace(/<a\s[^>]*?href=["']?([^"'\s>]+)[^>]*>([^<]*)<\/a>/gi, "\n[$2]($1)\n")
    .replace(/<h\d[^>]*>([^<]*)<\/h\d>/gi, "\n# $1\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => entities[e]);
}

/** "https://github.com/a/b" -> "b", anything else -> its host. */
function titleFromUrl(url: string): string {
  try {
    const u = new URL(url);
    const repo = u.hostname === "github.com" ? u.pathname.split("/")[2] : "";
    return repo || u.hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

type Segment = { text: string; hash: boolean; numbered: boolean; paragraph: number };

/** Lines, or runs of 2+ spaces when the list was flattened on one line. */
function segments(chunk: string): Segment[] {
  return chunk.split(/\n\s*\n/).flatMap((para, paragraph) =>
    para.split(/\n|\s{2,}/).flatMap((raw) => {
      const hash = /^\s*#{1,6}\s/.test(raw);
      const line = raw.replace(/^[\s#>*•|→-]+|[*`|]+/g, " ").trim();
      const num = NUMBERED.exec(line);
      const text = (num ? num[1] : line).trim();
      if (!/\p{L}/u.test(text) || NOISE.test(text)) return [];
      return [{ text, hash, numbered: !!num, paragraph }];
    }),
  );
}

export function parseList(input: string): { items: ListItem[]; dropped: number } {
  const text = fromHtml(input.replace(/\r\n?/g, "\n"));
  const items: ListItem[] = [];
  const seen = new Set<string>();
  let section = "";
  let from = 0;
  let dropped = 0;

  for (const m of text.matchAll(URL_RE)) {
    const url = m[0].replace(/[.,;:!?]+$/, "");
    let before = text.slice(from, m.index);
    const md = /\[([^\]\n]+)\]\(\s*$/.exec(before);
    if (md) before = before.slice(0, md.index);

    // "url — description" or "[title](url): description", on the same line.
    const end = m.index + url.length;
    const tail = /^\)?[^\S\n]*[—–:-][^\S\n]+([^\n]+?)(?=\n|\s{2,}|$)/.exec(text.slice(end, end + 1200));
    const after = tail && !tail[1].includes("://") ? tail : null;
    from = end + (after ? after[0].length : 0);

    const segs = segments(before);
    const texts: Segment[] = [];
    segs.forEach((s, i) => {
      const last = !md && i === segs.length - 1; // the line right above a link names the link
      const upper = /\p{Lu}{2}/u.test(s.text) && s.text === s.text.toUpperCase();
      const heading = !last && (s.hash || (!SEP.test(s.text) &&
        (upper || s.text.endsWith(":") || (s.numbered && segs.slice(i + 1).some((x) => SEP.test(x.text))))));
      if (heading) {
        section = s.text.replace(/\s*:$/, "");
        texts.length = 0;
      } else texts.push(s);
    });

    if (seen.has(url)) continue;
    seen.add(url);
    if (items.length >= LIST_MAX) { dropped++; continue; }

    let title = md?.[1].trim() ?? "";
    let note = after?.[1].trim() ?? "";
    if (!title && texts.length) {
      const named = texts.findLastIndex((s) => SEP.test(s.text));
      // No "name — description" line: use the paragraph just above the link, first line as the name.
      const own = named >= 0 ? texts.slice(named) : texts.filter((s) => s.paragraph === texts[texts.length - 1].paragraph);
      const [head, ...rest] = own.map((s) => s.text);
      const sep = SEP.exec(head);
      title = sep ? head.slice(0, sep.index) : head.replace(/\s*:$/, "");
      note = [sep ? head.slice(sep.index + sep[0].length) : "", ...rest, note].filter(Boolean).join(" ");
    }
    items.push({
      url,
      title: (title || titleFromUrl(url)).slice(0, LIMITS.title),
      note: note.slice(0, LIMITS.note),
      section: section.slice(0, LIMITS.section),
    });
  }
  return { items, dropped };
}

/** Items grouped by section, in first-seen order. */
export function bySection<T extends { section: string }>(items: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const i of items) groups.set(i.section, [...(groups.get(i.section) ?? []), i]);
  return [...groups];
}

export function toMarkdown(name: string, items: ListItem[]): string {
  const blocks = bySection(items).map(([section, list]) =>
    [...(section ? [`## ${section}`, ""] : []), ...list.map((i) => `- [${i.title}](${i.url})${i.note ? ` — ${i.note}` : ""}`)].join("\n"));
  return [`# ${name}`, ...blocks].join("\n\n") + "\n";
}
