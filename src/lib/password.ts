import bcrypt from "bcryptjs";

// Hash password memakai PBKDF2-SHA256 via WebCrypto (native di Cloudflare
// Workers dan Node 18+) — jauh lebih ringan daripada bcryptjs (JavaScript
// murni) yang dulu bikin login 503 sesekali saat worker dingin.
//
// Format baru: pbkdf2$<iterasi>$<salt-base64url>$<hash-base64url>
//   contoh: pbkdf2$100000$<22 karakter salt>$<43 karakter hash>
// Hash lama bcrypt tetap dikenali (awalan $2a$/$2b$/$2y$) dan diverifikasi
// lewat bcryptjs; saat login berhasil dengan hash lama, login route
// meng-upgrade-nya ke format baru secara transparan (lihat login route).
// Kolom User.passwordHash sudah String — tidak butuh migrasi D1.

export const PBKDF2_ITERATIONS = 100000;
const PBKDF2_SALT_BYTES = 16;
const PBKDF2_HASH_BYTES = 32;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// Perbandingan waktu-konstan atas byte (tanpa node:crypto, supaya tetap
// jalan di Workers tanpa flag nodejs_compat).
function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(PBKDF2_SALT_BYTES);
  crypto.getRandomValues(salt);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    PBKDF2_HASH_BYTES * 8
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToBase64Url(salt)}$${bytesToBase64Url(new Uint8Array(bits))}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash) return false;
  // Hash lama bcrypt ($2a$/$2b$/$2y$) — fallback bcryptjs.
  if (storedHash.startsWith("$2")) {
    try {
      return await bcrypt.compare(password, storedHash);
    } catch {
      return false;
    }
  }
  // Hash baru PBKDF2.
  if (storedHash.startsWith("pbkdf2$")) {
    try {
      const parts = storedHash.split("$");
      if (parts.length !== 4) return false;
      const iterations = Number(parts[1]);
      if (!Number.isInteger(iterations) || iterations <= 0) return false;
      const salt = base64UrlToBytes(parts[2]);
      const expected = base64UrlToBytes(parts[3]);
      if (salt.length === 0 || expected.length === 0) return false;
      const key = await crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(password),
        "PBKDF2",
        false,
        ["deriveBits"]
      );
      const bits = await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
        key,
        expected.length * 8
      );
      return timingSafeEqual(new Uint8Array(bits), expected);
    } catch {
      return false;
    }
  }
  // Format tidak dikenal — tolak.
  return false;
}

// True bila hash masih format lama (bcrypt) dan layak di-upgrade ke PBKDF2
// saat pemiliknya login berikutnya.
export function needsRehash(storedHash: string): boolean {
  return storedHash.startsWith("$2");
}
