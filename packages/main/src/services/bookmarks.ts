import { randomId } from "@nexus/shared/utils/id";
import { getDb, stmt, toTs } from "../db";

/**
 * Bookmark portability.
 *
 * Uses the Netscape Bookmark File Format (the same HTML every browser's
 * "Export bookmarks" produces), so files round-trip between Nexus, Chrome,
 * Firefox, Edge and Safari without a bespoke format.
 */

type BookmarkNode = {
  id: string;
  parentId: string | null;
  folder: boolean;
  title: string;
  url: string | null;
  orderIndex: number;
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function childrenOf(parentId: string | null): BookmarkNode[] {
  return stmt<BookmarkNode, [string | null]>(
    "SELECT id, parent_id, folder, title, url, order_index FROM bookmarks WHERE parent_id IS ? ORDER BY order_index",
  ).all(parentId);
}

function serialize(parentId: string | null, depth: number): string {
  const pad = "    ".repeat(depth + 1);
  let out = "";
  for (const node of childrenOf(parentId)) {
    if (node.folder) {
      out += `${pad}<DT><H3>${escapeHtml(node.title)}</H3>\n`;
      out += `${pad}<DL><p>\n`;
      out += serialize(node.id, depth + 1);
      out += `${pad}</DL><p>\n`;
    } else if (node.url) {
      const attrs = node.title
        ? ` ADD_DATE="${toTs(new Date())}"`
        : "";
      out += `${pad}<DT><A HREF="${escapeHtml(node.url)}"${attrs}>${escapeHtml(node.title)}</A>\n`;
    }
  }
  return out;
}

export function buildBookmarkHtml(): string {
  const body = serialize(null, 0);
  return `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>Bookmarks</TITLE>
<H1>Bookmarks</H1>
<DL><p>
${body}</DL><p>
`;
}

/**
 * Parse Netscape bookmark HTML. Deliberately a small hand-rolled scanner rather
 * than a full DOM parse: the format is a flat tag stream and pulling in a HTML
 * parser for it would be heavier than the job warrants.
 */
export function importBookmarkHtml(html: string): number {
  if (!html || html.trim().length === 0) return 0;

  const now = toTs(new Date());
  // Stack of folder ids; index 0 is the implicit root.
  const stack: Array<string | null> = [null];
  let imported = 0;
  let order = 0;

  const tag = /<DT\s*([^>]*)>/gi;
  let match: RegExpExecArray | null;

  const insert = (
    title: string,
    url: string | null,
    folder: boolean,
  ): void => {
    const parentId = stack[stack.length - 1] ?? null;
    stmt<unknown, [string, string | null, number, string, string | null, number, number, number]>(
      `INSERT INTO bookmarks (id, parent_id, folder, title, url, icon, order_index, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
    ).run(randomId("bm"), parentId, folder ? 1 : 0, title, url, order++, now, now);
    imported += 1;
    return;
  };

  while ((match = tag.exec(html)) !== null) {
    const attrs = match[1] ?? "";

    const href = attrs.match(/HREF\s*=\s*"([^"]*)"/i)?.[1];
    if (href) {
      const title = attrs.match(/>([^<]*)</)?.[1] ?? href;
      insert(decodeEntities(title), decodeEntities(href), false);
      continue;
    }

    // A folder: <DT><H3>Name</H3> followed by <DL>
    const tail = html.slice(tag.lastIndex, tag.lastIndex + 400);
    const name = tail.match(/<H3[^>]*>([^<]*)<\/H3>/i)?.[1];
    if (name !== undefined) {
      const id = randomId("bm");
      const parentId = stack[stack.length - 1] ?? null;
      stmt<
        unknown,
        [string, string | null, string, number, number, number]
      >(
        `INSERT INTO bookmarks (id, parent_id, folder, title, url, icon, order_index, created_at, updated_at)
         VALUES (?, ?, 1, ?, NULL, NULL, ?, ?, ?)`,
      ).run(id, parentId, decodeEntities(name) || "Folder", order++, now, now);
      imported += 1;
      stack.push(id);
    }
  }

  return imported;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCharCode(Number(d)));
}

/** Ensures the DB is open before callers touch it. */
export function ensureOpen(): void {
  getDb();
}