// Usage: node scripts/hash-password.mjs 'mot-de-passe'  -> value for AUTH_PASSWORD_HASH
// Same parameters as src/lib/auth.ts. Output has no "$", so it is safe in Compose/Coolify env.
import { argon2Sync, randomBytes } from "node:crypto";

const pw = process.argv[2];
if (!pw || pw.length < 12) {
  console.error("Donne un mot de passe d'au moins 12 caractères.");
  process.exit(1);
}
const nonce = randomBytes(16);
const tag = argon2Sync("argon2id", { message: pw, nonce, parallelism: 1, tagLength: 32, memory: 19456, passes: 2 });
console.log(`argon2id:${nonce.toString("base64url")}:${tag.toString("base64url")}`);
