import { argon2Sync, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

// Single-user auth (plan §12). Password: Node's built-in argon2id. Session: HMAC-signed expiry cookie.
export const COOKIE = "ameera_session";
const TTL_S = 60 * 60 * 24 * 14;
const ARGON = { parallelism: 1, tagLength: 32, memory: 19456, passes: 2 }; // OWASP minimum for argon2id

export function hashPassword(password: string): string {
  const nonce = randomBytes(16);
  const tag = argon2Sync("argon2id", { message: password, nonce, ...ARGON });
  return `argon2id:${nonce.toString("base64url")}:${tag.toString("base64url")}`;
}

export function verifyPassword(password: string): boolean {
  const [alg, salt, hash] = (process.env.AUTH_PASSWORD_HASH ?? "").split(":");
  if (alg !== "argon2id" || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const tag = argon2Sync("argon2id", { message: password, nonce: Buffer.from(salt, "base64url"), ...ARGON });
  return tag.length === expected.length && timingSafeEqual(tag, expected);
}

function sign(exp: number): string {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret === "change-me") throw new Error("AUTH_SECRET non configuré");
  return createHmac("sha256", secret).update(`ameera:${exp}`).digest("base64url");
}

export function newSessionToken(): { token: string; maxAge: number } {
  const exp = Math.floor(Date.now() / 1000) + TTL_S;
  return { token: `${exp}.${sign(exp)}`, maxAge: TTL_S };
}

export function isValidToken(token: string | undefined): boolean {
  if (!token) return false;
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!exp || exp < Date.now() / 1000 || !sig) return false;
  const a = Buffer.from(sig), b = Buffer.from(sign(exp));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Defense in depth for Server Actions and Route Handlers (proxy.ts also guards pages). */
export async function requireSession(): Promise<void> {
  if (!isValidToken((await cookies()).get(COOKIE)?.value)) throw new Error("Non authentifié");
}

// Naive in-memory login rate limit: 5 attempts / IP / minute. ponytail: resets on restart, fine for one user.
const attempts = new Map<string, number[]>();
export function loginAllowed(ip: string): boolean {
  const now = Date.now();
  const recent = (attempts.get(ip) ?? []).filter((t) => now - t < 60_000);
  recent.push(now);
  attempts.set(ip, recent);
  return recent.length <= 5;
}
