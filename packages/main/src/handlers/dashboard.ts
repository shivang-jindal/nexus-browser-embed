// Dashboard IPC handlers.
//
// Exposes dashboard documents (docs, presentations, forms) to the renderer
// through typed IPC channels. All data lives in SQLite; nothing leaves the
// machine.

import { registerIpc } from "../ipc-registry";
import {
  createDocument,
  deleteDocument,
  getDocument,
  listDocuments,
  listDocumentsByType,
  updateDocument,
  countDocumentsByType,
  type DashboardDocument,
  type DocType,
} from "../services/dashboard";
import { z } from "zod";

/* ================================================================== *
 * Schemas
 * ================================================================== */

const DocTypeSchema = z.enum(["doc", "presentation", "form"]);

const DashboardDocumentSchema = z.object({
  id: z.string(),
  type: DocTypeSchema,
  title: z.string(),
  content: z.any(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const CreateDocumentInputSchema = z.object({
  type: DocTypeSchema,
  title: z.string().min(1).max(200),
  content: z.any().optional(),
});

const UpdateDocumentInputSchema = z.object({
  id: z.string(),
  title: z.string().min(1).max(200).optional(),
  content: z.any().optional(),
});

const DocumentIdInputSchema = z.object({
  id: z.string(),
});

/* ================================================================== *
 * Registration
 * ================================================================== */

export function registerDashboardHandlers(): void {
  /* list all documents */
  registerIpc("dashboard:list", () => {
    const docs = listDocuments();
    return { documents: docs.map((d) => DashboardDocumentSchema.parse(d)) };
  });

  /* list documents of one type */
  registerIpc("dashboard:listByType", (_e, input) => {
    const docs = listDocumentsByType(input.type);
    return { documents: docs.map((d) => DashboardDocumentSchema.parse(d)) };
  });

  /* get one document */
  registerIpc("dashboard:get", (_e, input) => {
    const doc = getDocument(input.id);
    if (!doc) return { document: null };
    return { document: DashboardDocumentSchema.parse(doc) };
  });

  /* create a document */
  registerIpc("dashboard:create", (_e, input) => {
    const doc = createDocument(input);
    return { document: DashboardDocumentSchema.parse(doc) };
  });

  /* update a document */
  registerIpc("dashboard:update", (_e, input) => {
    const doc = updateDocument(input);
    if (!doc) throw new Error(`Document not found: ${input.id}`);
    return { document: DashboardDocumentSchema.parse(doc) };
  });

  /* delete a document */
  registerIpc("dashboard:delete", (_e, input) => {
    const ok = deleteDocument(input.id);
    return { ok };
  });

  /* counts by type */
  registerIpc("dashboard:counts", () => {
    return countDocumentsByType();
  });
}

/* ================================================================== *
 * Schema registration (added to the shared IPC contract)
 * ================================================================== */

// These types are re-exported so the shared IPC schema can reference them.
export type { DashboardDocument, DocType };
export {
  DashboardDocumentSchema,
  CreateDocumentInputSchema,
  UpdateDocumentInputSchema,
  DocumentIdInputSchema,
};
