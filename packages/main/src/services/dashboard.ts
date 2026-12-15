// Dashboard documents service.
//
// Stores docs, presentations, and forms created inside Nexus. Every document
// is a row in `dashboard_documents` with a JSON content blob. Nothing here
// touches the network - all data lives in the local SQLite database under
// userData/nexus.sqlite3, the same database the rest of the browser uses.

import { stmt, toTs } from "../db";
import { randomId } from "@nexus/shared/utils/id";

export type DocType = "doc" | "presentation" | "form";

export type DashboardDocument = {
  id: string;
  type: DocType;
  title: string;
  content: unknown;
  createdAt: number;
  updatedAt: number;
};

type DashboardDocumentRow = {
  id: string;
  type: string;
  title: string;
  content: string;
  created_at: number;
  updated_at: number;
};

const toDoc = (r: DashboardDocumentRow): DashboardDocument => ({
  id: r.id,
  type: r.type as DocType,
  title: r.title,
  content: JSON.parse(r.content),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const INSERT_DOC = `
  INSERT INTO dashboard_documents (id, type, title, content, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
`;

const UPDATE_DOC = `
  UPDATE dashboard_documents
   SET title = ?, content = ?, updated_at = ?
   WHERE id = ?
`;

/* ================================================================== *
 * CRUD
 * ================================================================== */

/** List every dashboard document, newest first. */
export function listDocuments(): DashboardDocument[] {
  return stmt<DashboardDocumentRow, []>(
    `SELECT id, type, title, content, created_at, updated_at
     FROM dashboard_documents
     ORDER BY updated_at DESC`,
  )
    .all()
    .map(toDoc);
}

/** List documents of one type. */
export function listDocumentsByType(type: DocType): DashboardDocument[] {
  return stmt<DashboardDocumentRow, [string]>(
    `SELECT id, type, title, content, created_at, updated_at
     FROM dashboard_documents
     WHERE type = ?
     ORDER BY updated_at DESC`,
  )
    .all(type)
    .map(toDoc);
}

/** Get one document by id. */
export function getDocument(id: string): DashboardDocument | undefined {
  const row = stmt<DashboardDocumentRow, [string]>(
    `SELECT id, type, title, content, created_at, updated_at
     FROM dashboard_documents
     WHERE id = ?`,
  ).get(id);
  if (!row) return undefined;
  return toDoc(row);
}

/** Create a new document. Returns the created document. */
export function createDocument(input: {
  type: DocType;
  title: string;
  content?: unknown;
}): DashboardDocument {
  const id = randomId("doc");
  const now = toTs(new Date());
  const content = JSON.stringify(input.content ?? {});
  stmt(INSERT_DOC).run(id, input.type, input.title, content, now, now);
  return getDocument(id)!;
}

/** Update a document. Returns the updated document, or undefined if missing. */
export function updateDocument(input: {
  id: string;
  title?: string;
  content?: unknown;
}): DashboardDocument | undefined {
  const existing = getDocument(input.id);
  if (!existing) return undefined;

  const title = input.title ?? existing.title;
  const content =
    input.content !== undefined ? JSON.stringify(input.content) : JSON.stringify(existing.content);
  const now = toTs(new Date());

  stmt(UPDATE_DOC).run(title, content, now, input.id);
  return getDocument(input.id);
}

/** Delete a document. Returns true if something was deleted. */
export function deleteDocument(id: string): boolean {
  const existing = getDocument(id);
  if (!existing) return false;
  stmt<unknown, [string]>("DELETE FROM dashboard_documents WHERE id = ?").run(id);
  return true;
}

/** Count documents by type. */
export function countDocumentsByType(): Record<DocType, number> {
  const out: Record<DocType, number> = { doc: 0, presentation: 0, form: 0 };
  for (const type of ["doc", "presentation", "form"] as const) {
    const row = stmt<{ n: number }, [string]>(
      `SELECT COUNT(*) AS n FROM dashboard_documents WHERE type = ?`,
    ).get(type);
    out[type] = row?.n ?? 0;
  }
  return out;
}
