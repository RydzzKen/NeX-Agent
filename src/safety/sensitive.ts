import path from "node:path";

/** Nama file yang selalu dianggap sensitif (berisi rahasia/kredensial). */
const SENSITIVE_BASENAMES = new Set([
  ".git-credentials",
  ".netrc",
  "_netrc",
  ".npmrc",
  ".pypirc",
  ".htpasswd",
  ".envrc",
  ".pgpass",
  ".my.cnf",
  "pgpass",
  "my.cnf",
  "shadow",
  "gshadow",
  "sudoers",
  "credentials.json",
  "credentials.yaml",
  "credentials.yml",
  "secrets.json",
  "secrets.yaml",
  "secrets.yml",
  "secrets.toml",
  "service-account.json",
]);

/** Segmen direktori yang isinya dianggap sensitif. */
const SENSITIVE_SEGMENTS = new Set([".ssh", ".aws", ".gnupg", ".docker", ".kube", ".azure"]);

/** Suffix `.env` yang aman dibaca (contoh, bukan rahasia). */
const SAFE_ENV_SUFFIXES = new Set(["example", "sample", "template", "dist"]);

/**
 * True bila path menunjuk ke file yang lazim menyimpan rahasia (.env,
 * kredensial, private key). Dipakai untuk memaksa konfirmasi meski
 * allow-all/--yes aktif.
 */
export function isSensitivePath(target: string): boolean {
  const normalized = target.replace(/\\/g, "/");
  const base = path.posix.basename(normalized).toLowerCase();
  const segments = normalized.toLowerCase().split("/").filter(Boolean);

  if (segments.some((segment) => SENSITIVE_SEGMENTS.has(segment))) return true;
  if (SENSITIVE_BASENAMES.has(base)) return true;

  if (base === ".env" || base.startsWith(".env.")) {
    const suffix = base.slice(".env.".length);
    if (base === ".env" || !SAFE_ENV_SUFFIXES.has(suffix)) return true;
  }

  if (/^id_(rsa|dsa|ecdsa|ed25519)$/.test(base)) return true;
  if (/\.(pem|key|p12|pfx|keystore|jks|p8)$/.test(base)) return true;
  return false;
}

/**
 * Perintah yang mencetak variabel lingkungan tanpa perlu menyebut nama file —
 * `cat .env` sudah tertangkap lewat token path, tapi `env`/`printenv` tidak.
 */
const ENV_DUMP_PATTERNS: RegExp[] = [
  /(^|[;&|]\s*)set\s*($|[;&|])/,
  /(^|[;&|]\s*)export(\s+-p)?\s*($|[;&|])/,
  /(^|[;&|]\s*)declare\s+-x\s*($|[;&|])/,
  /\bcompgen\s+-v\b/,
  /\/proc\/[^/\s]+\/environ\b/,
];

/**
 * Perintah yang mencetak kredensial tersimpan (token, sandi koneksi) walau
 * tidak menyentuh path yang terdeteksi `isSensitivePath`.
 */
const SECRET_COMMAND_PATTERNS: RegExp[] = [
  /\bgit\s+config\s+(--list\b|-l\b|--get\b|--get-regexp\b)/,
  /\bgit\s+remote\s+(-v\b|get-url\b)/,
  /\b(?:npm|pnpm|yarn)\s+config\s+(?:list|ls)\b/,
  /\bdocker\s+(?:inspect|compose\s+config)\b/,
  /\bkubectl\s+(?:get|describe)\s+secrets?\b/,
  /\baws\s+(?:configure|secretsmanager|ssm\s+get-parameter)\b/,
  /\bgcloud\s+(?:config\s+list|secrets)\b/,
  /\bvault\s+kv\s+get\b/,
];

/** Token perintah setelah kutip dan backslash dibuang. */
function tokenize(command: string): string[] {
  return command
    .replace(/\\/g, "")
    .replace(/["'`]/g, "")
    .split(/[\s;&|()<>=]+/)
    .filter(Boolean);
}

/**
 * Deteksi apakah sebuah perintah shell berpotensi menyentuh atau mencetak
 * rahasia. Heuristik berbasis token; arahnya sengaja "aman" (lebih baik
 * bertanya sekali lebih banyak).
 *
 * Kutip dan backslash dibuang lebih dulu supaya trik seperti `cat .e''nv`
 * tidak lolos.
 */
export function commandTouchesSensitive(command: string): boolean {
  if (ENV_DUMP_PATTERNS.some((pattern) => pattern.test(command))) return true;
  if (SECRET_COMMAND_PATTERNS.some((pattern) => pattern.test(command))) return true;

  const tokens = tokenize(command);
  if (tokens.some((token) => token === "env" || token === "printenv")) return true;

  return tokens.some((token) => isSensitivePath(token.replace(/^~(?=\/)/, process.env.HOME ?? "~")));
}
