import { Pool, type PoolClient } from "pg";

const g = globalThis as unknown as { pool?: Pool };

// One pool per process (dev HMR re-imports modules).
export const db = (g.pool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5 }));

/** One transaction on a dedicated pooled client: commits if `fn` resolves, rolls back if it throws. */
export async function tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
