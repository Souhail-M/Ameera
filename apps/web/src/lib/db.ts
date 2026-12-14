import { Pool } from "pg";

const g = globalThis as unknown as { pool?: Pool };

// One pool per process (dev HMR re-imports modules).
export const db = (g.pool ??= new Pool({ connectionString: process.env.DATABASE_URL, max: 5 }));
