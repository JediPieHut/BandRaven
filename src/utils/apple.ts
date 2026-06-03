import { createCipheriv, createDecipheriv, createPrivateKey, randomBytes, createHash, sign } from "node:crypto";
import { readFileSync } from "node:fs";

// ── PEM loading ─────────────────────────────────────────────

export function loadApplePrivateKey(): string | null {
  const keyPath = process.env.APPLE_PRIVATE_KEY_PATH;
  const keyInline = process.env.APPLE_PRIVATE_KEY;
  if (!keyPath && !keyInline) return null;

  let keyPem = keyInline || "";
  if (keyPath) {
    keyPem = readFileSync(keyPath, "utf-8");
  }
  keyPem = keyPem.trim().replace(/^['"]|['"]$/g, "").replace(/\\n/g, "\n").trim();
  if (!keyPem.includes("BEGIN PRIVATE KEY")) {
    try {
      const decoded = Buffer.from(keyPem, "base64").toString("utf-8");
      if (decoded.includes("BEGIN PRIVATE KEY")) keyPem = decoded;
    } catch { /* non-fatal: key may already be decoded */ }
  }
  if (!keyPem.includes("BEGIN PRIVATE KEY")) return null;
  return keyPem;
}

// ── ES256 JWT signing (no runtime deps — uses Node crypto) ──

export function signES256JWT(
  payload: Record<string, unknown>,
  keyId: string,
  privateKeyPem: string,
): string {
  const privateKey = createPrivateKey({ key: privateKeyPem, format: "pem", type: "pkcs8" });

  const header = { alg: "ES256", kid: keyId };
  const headerB64 = b64url(JSON.stringify(header));
  const payloadB64 = b64url(JSON.stringify(payload));

  const signature = sign("sha256", Buffer.from(`${headerB64}.${payloadB64}`), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${headerB64}.${payloadB64}.${signature}`;
}

function b64url(s: string): string {
  return Buffer.from(s).toString("base64url");
}

// ── Token encryption (AES-256-GCM) ──────────────────────────

function encryptionKey(): Buffer {
  const envKey = process.env.APPLE_TOKEN_ENCRYPTION_KEY;
  if (envKey) return Buffer.from(envKey, "hex");
  // Derive from the Apple private key as fallback (deterministic per deployment)
  const pem = loadApplePrivateKey();
  if (pem) return createHash("sha256").update(pem).digest();
  // Last resort — not safe but allows dev workflows without env config
  return createHash("sha256").update("bandraven-fallback-key").digest();
}

export function encryptToken(plaintext: string): string {
  const key = encryptionKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf-8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("hex")}:${encrypted.toString("hex")}:${tag.toString("hex")}`;
}

export function decryptToken(encoded: string): string | null {
  try {
    const parts = encoded.split(":");
    if (parts.length !== 3) return null;
    const key = encryptionKey();
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[0], "hex"));
    decipher.setAuthTag(Buffer.from(parts[2], "hex"));
    return decipher.update(parts[1], "hex", "utf-8") + decipher.final("utf-8");
  } catch {
    return null;
  }
}

// ── Apple Music developer token (moved from releaseSearch.ts) ──

export async function getAppleDevToken(): Promise<string | null> {
  const teamId = process.env.APPLE_TEAM_ID;
  const keyId = process.env.APPLE_KEY_ID;
  const pem = loadApplePrivateKey();
  if (!teamId || !keyId || !pem) return null;
  try {
    return signES256JWT(
      { iss: teamId, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 150 * 24 * 3600 },
      keyId,
      pem,
    );
  } catch (e) {
    console.warn("[apple] dev token error:", e);
    return null;
  }
}