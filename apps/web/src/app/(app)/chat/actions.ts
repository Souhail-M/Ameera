"use server";

import { requireSession } from "@/lib/auth";
import { loadSession, listSessions as listSessionsDb, MAX_TEXT, triggerChat, UUID, type ChatMessageView, type SessionSummary } from "@/lib/chat";
import { db, tx } from "@/lib/db";

type Fail = { ok: false; message: string };
const fail = (message: string): Fail => ({ ok: false, message });
const uuid = (v: unknown): string | null => (typeof v === "string" && UUID.test(v) ? v : null);

/** The worker could not be reached (or refused): surface it on the message instead of leaving it pending forever. */
async function trigger(assistantId: string) {
  if (!(await triggerChat(assistantId))) {
    await db.query("UPDATE chat_messages SET status = 'error', error = 'Worker injoignable' WHERE id = $1 AND status = 'pending'", [assistantId]);
  }
}

export async function sendMessage(input: {
  sessionId?: string | null;
  projectId?: string | null;
  text: string;
}): Promise<{ ok: true; sessionId: string; assistantId: string } | Fail> {
  await requireSession();
  const text = typeof input?.text === "string" ? input.text.trim() : "";
  if (!text) return fail("Message vide.");
  if (text.length > MAX_TEXT) return fail(`Message trop long (${MAX_TEXT} caractères max).`);
  const sessionId = input.sessionId ? uuid(input.sessionId) : null;
  const projectId = input.projectId ? uuid(input.projectId) : null;
  if ((input.sessionId && !sessionId) || (input.projectId && !projectId)) return fail("Identifiant invalide.");

  const out = await tx(async (c): Promise<Fail | { sessionId: string; assistantId: string }> => {
    let sid = sessionId;
    if (sid) {
      const s = await c.query("SELECT 1 FROM chat_sessions WHERE id = $1 FOR UPDATE", [sid]);
      if (!s.rowCount) return fail("Conversation introuvable.");
      const p = await c.query(
        "SELECT 1 FROM chat_messages WHERE session_id = $1 AND status = 'pending' AND created_at > now() - interval '10 minutes' LIMIT 1",
        [sid],
      );
      if (p.rowCount) return fail("Une réponse est déjà en cours.");
    } else {
      if (projectId) {
        const p = await c.query("SELECT 1 FROM projects WHERE id = $1 AND status = 'active'", [projectId]);
        if (!p.rowCount) return fail("Projet introuvable.");
      }
      const title = text.replace(/\s+/g, " ").slice(0, 60);
      sid = (await c.query<{ id: string }>("INSERT INTO chat_sessions (project_id, title) VALUES ($1, $2) RETURNING id", [projectId, title])).rows[0].id;
    }
    await c.query(
      "INSERT INTO chat_messages (session_id, role, content, status, created_at) VALUES ($1, 'user', $2, 'done', clock_timestamp())",
      [sid, text],
    );
    const a = await c.query<{ id: string }>(
      "INSERT INTO chat_messages (session_id, role, content, status, created_at) VALUES ($1, 'assistant', '', 'pending', clock_timestamp()) RETURNING id",
      [sid],
    );
    await c.query("UPDATE chat_sessions SET updated_at = now() WHERE id = $1", [sid]);
    return { sessionId: sid, assistantId: a.rows[0].id };
  });
  if ("ok" in out) return out;
  await trigger(out.assistantId);
  return { ok: true, ...out };
}

/** Re-runs an errored (or stuck) answer. Only the last message of a conversation can be retried. */
export async function retryMessage(messageId: string): Promise<{ ok: true } | Fail> {
  await requireSession();
  const id = uuid(messageId);
  if (!id) return fail("Identifiant invalide.");
  const res = await db.query(
    `UPDATE chat_messages m SET status = 'pending', error = NULL, content = '', metadata = '{}', cited_chunk_ids = '{}', llm_provider = NULL,
            created_at = clock_timestamp()
      WHERE m.id = $1 AND m.role = 'assistant' AND m.status IN ('error', 'pending')
        AND NOT EXISTS (SELECT 1 FROM chat_messages n WHERE n.session_id = m.session_id AND n.created_at > m.created_at)`,
    [id],
  );
  if (!res.rowCount) return fail("Cette réponse ne peut pas être relancée.");
  await trigger(id);
  return { ok: true };
}

export async function renameSession(sessionId: string, title: string): Promise<{ ok: true } | Fail> {
  await requireSession();
  const id = uuid(sessionId);
  const t = typeof title === "string" ? title.trim().slice(0, 120) : "";
  if (!id || !t) return fail("Titre invalide.");
  const res = await db.query("UPDATE chat_sessions SET title = $2 WHERE id = $1", [id, t]);
  return res.rowCount ? { ok: true } : fail("Conversation introuvable.");
}

export async function deleteSession(sessionId: string): Promise<{ ok: true } | Fail> {
  await requireSession();
  const id = uuid(sessionId);
  if (!id) return fail("Identifiant invalide.");
  await tx(async (c) => {
    await c.query("DELETE FROM chat_messages WHERE session_id = $1", [id]);
    await c.query("DELETE FROM chat_sessions WHERE id = $1", [id]);
  });
  return { ok: true };
}

export async function getSession(sessionId: string): Promise<{ ok: true; session: SessionSummary; messages: ChatMessageView[] } | Fail> {
  await requireSession();
  const id = uuid(sessionId);
  if (!id) return fail("Identifiant invalide.");
  const s = await loadSession(id);
  return s ? { ok: true, ...s } : fail("Conversation introuvable.");
}

export async function listSessions(): Promise<SessionSummary[]> {
  await requireSession();
  return listSessionsDb();
}
