import { db } from "@/lib/db";
import { callWorker } from "@/lib/worker";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_TEXT = 4000;

export type Citation = {
  n: number;
  chunk_id: string;
  source_id: string;
  title: string;
  url: string | null;
  sensitivity: string;
  snippet: string;
};
export type SecretLink = { source_id: string; title: string; url: string | null };
export type MessageMeta = {
  model?: string;
  elapsed_s?: number;
  retrieved?: number;
  citations?: Citation[];
  secret_links?: SecretLink[];
};
export type ChatMessageView = {
  id: string;
  role: "user" | "assistant";
  content: string;
  status: "pending" | "done" | "error";
  error: string | null;
  provider: string | null; // gemini | local | none
  meta: MessageMeta;
  createdAt: string; // ISO
};
export type SessionSummary = { id: string; title: string; projectId: string | null; projectName: string | null; updatedAt: string };

/** Asks the worker to generate the answer for an assistant placeholder; false when it is unreachable. */
export async function triggerChat(messageId: string): Promise<boolean> {
  const res = await callWorker("/chat", { message_id: messageId }, 5000);
  return !!res?.ok;
}

export async function listSessions(): Promise<SessionSummary[]> {
  const { rows } = await db.query(
    `SELECT s.id, coalesce(s.title, 'Sans titre') AS title, s.project_id, p.name AS project_name, s.updated_at
       FROM chat_sessions s LEFT JOIN projects p ON p.id = s.project_id
      ORDER BY s.updated_at DESC LIMIT 30`,
  );
  return rows.map((r) => ({
    id: r.id, title: r.title, projectId: r.project_id, projectName: r.project_name, updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

export async function loadSession(id: string): Promise<{ session: SessionSummary; messages: ChatMessageView[] } | null> {
  const [s, m] = await Promise.all([
    db.query(
      `SELECT s.id, coalesce(s.title, 'Sans titre') AS title, s.project_id, p.name AS project_name, s.updated_at
         FROM chat_sessions s LEFT JOIN projects p ON p.id = s.project_id WHERE s.id = $1`,
      [id],
    ),
    db.query(
      `SELECT id, role, content, status, error, llm_provider, metadata, created_at
         FROM chat_messages WHERE session_id = $1 ORDER BY created_at, role DESC`,
      [id],
    ),
  ]);
  const r = s.rows[0];
  if (!r) return null;
  return {
    session: { id: r.id, title: r.title, projectId: r.project_id, projectName: r.project_name, updatedAt: new Date(r.updated_at).toISOString() },
    messages: m.rows.map((x) => ({
      id: x.id,
      role: x.role,
      content: x.content,
      status: x.status,
      error: x.error,
      provider: x.llm_provider,
      meta: x.metadata && typeof x.metadata === "object" ? x.metadata : {},
      createdAt: new Date(x.created_at).toISOString(),
    })),
  };
}
