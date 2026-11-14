/**
 * Penyamaran nilai rahasia pada keluaran tool.
 *
 * Ditegakkan di satu choke point (`core/loop.ts`) supaya model tidak pernah
 * menerima nilai mentah — bukan mengandalkan kepatuhan model. Dengan begitu
 * model yang "bandel" tetap tidak bisa mengulang nilai yang tidak pernah ia
 * terima, dan transkrip/sesi di disk juga tidak menyimpannya.
 */

export const SECRET_MASK = "***";

/**
 * Nama key yang nilainya dianggap rahasia pada baris `KEY=nilai`.
 * Pemisah (`-`/`_`) diwajibkan di kedua sisi agar `MAX_TOKENS` tidak ikut
 * tersamarkan.
 */
const SECRET_KEY =
  /(^|[-_.])(api[-_]?key|secret|token|password|passwd|passphrase|credential|private[-_]?key|access[-_]?key|auth[-_]?token|auth[-_]?key|authorization|client[-_]?secret|bearer|cookie|session[-_]?id|dsn|connection[-_]?string|pwd|key)([-_.]|$)/i;

/** Baris bergaya `.env`: `[export ]KEY=nilai` (key boleh bertitik, mis. `remote.origin.url`). */
const ENV_LINE = /^([ \t]*(?:export[ \t]+)?)([A-Za-z_][A-Za-z0-9_.]*)([ \t]*=[ \t]*)(.*)$/;

/** String bergaya `"KEY=nilai"` di dalam JSON (mis. keluaran `docker inspect`). */
const QUOTED_ASSIGNMENT = /"([A-Za-z_][A-Za-z0-9_.]*)=([^"]*)"/g;

/** Nilai berupa referensi variabel, bukan rahasia (mis. `${DB_URL}`). */
const VAR_REFERENCE = /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?$/;

type Pattern = [RegExp, string];

/**
 * Pola nilai yang bentuknya sendiri sudah menandakan rahasia, terlepas dari
 * nama key. Urutan penting: blok multibaris lebih dulu.
 */
const VALUE_PATTERNS: Pattern[] = [
  [
    /-----BEGIN ([A-Z ]*)PRIVATE KEY-----[\s\S]*?-----END \1PRIVATE KEY-----/g,
    `-----BEGIN $1PRIVATE KEY-----\n${SECRET_MASK}\n-----END $1PRIVATE KEY-----`,
  ],
  // JWT (header.payload.signature)
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, SECRET_MASK],
  // Stripe
  [/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g, SECRET_MASK],
  // OpenAI / Anthropic
  [/\bsk-[A-Za-z0-9_-]{20,}/g, SECRET_MASK],
  // Google API key
  [/\bAIza[0-9A-Za-z_-]{30,}/g, SECRET_MASK],
  // GitHub
  [/\bgh[pousr]_[A-Za-z0-9]{20,}/g, SECRET_MASK],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, SECRET_MASK],
  // Slack
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, SECRET_MASK],
  // AWS access key id
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, SECRET_MASK],
  // npm / Hugging Face / Google OAuth client secret
  [/\bnpm_[A-Za-z0-9]{30,}/g, SECRET_MASK],
  [/\bhf_[A-Za-z0-9]{30,}/g, SECRET_MASK],
  [/\bGOCSPX-[A-Za-z0-9_-]{10,}/g, SECRET_MASK],
  // Header Authorization
  [/\b(Bearer|Basic)(\s+)([A-Za-z0-9._~+/=-]{12,})/g, `$1$2${SECRET_MASK}`],
  // Kredensial di dalam URL: scheme://user:pass@host
  [/\b([a-z][a-z0-9+.-]*:\/\/)([^@\s/]*):([^@\s/]+)@/gi, `$1$2:${SECRET_MASK}@`],
  // Nilai di dalam JSON: {"api_key": "..."}
  [
    /"([^"\\]*(?:api[-_]?key|secret|token|password|passwd|credential)[^"\\]*)"(\s*:\s*)"(?:[^"\\]|\\.)*"/gi,
    `"$1"$2"${SECRET_MASK}"`,
  ],
  // Argumen CLI: --password=... / --token ...
  [
    /(?<![\w-])(--?(?:password|passwd|token|api[-_]?key|secret)(?:=|\s+))(?:"[^"]*"|'[^']*'|\S+)/gi,
    `$1${SECRET_MASK}`,
  ],
];

function maskTokenValues(text: string): string {
  let out = text;
  for (const [pattern, replacement] of VALUE_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

/** Samarkan bagian nilai pada satu baris `KEY=nilai` bila perlu. */
function maskAssignment(rest: string, key: string): string {
  const cr = rest.endsWith("\r") ? "\r" : "";
  const body = cr ? rest.slice(0, -1) : rest;
  const trimmed = body.trim();
  if (trimmed === "" || trimmed === SECRET_MASK) return rest;

  // Referensi variabel bukan rahasia; jangan samarkan.
  if (VAR_REFERENCE.test(trimmed)) return rest;

  const quoted = trimmed.length >= 2 && /^(["']).*\1$/.test(trimmed);
  const inner = quoted ? trimmed.slice(1, -1) : trimmed;
  const quote = quoted ? trimmed[0]! : "";

  if (SECRET_KEY.test(key)) return `${quote}${SECRET_MASK}${quote}${cr}`;

  // Key tidak menandakan rahasia, tapi nilainya bisa (mis. URL berkredensial).
  const masked = maskTokenValues(inner);
  if (masked === inner) return rest;
  return `${quote}${masked}${quote}${cr}`;
}

function maskLine(line: string): string {
  const match = ENV_LINE.exec(line);
  if (!match) return line;
  const [, prefix, key, sep, rest] = match;
  const masked = maskAssignment(rest!, key!);
  return masked === rest ? line : `${prefix}${key}${sep}${masked}`;
}

/**
 * Nilai berkutip yang membentang beberapa baris (mis. private key multiline di
 * `.env`) disamarkan seluruhnya. Tanpa ini, hanya baris pertama yang tertutup
 * dan sisa isinya lolos.
 */
function maskMultilineValues(text: string): string {
  const MAX_CONTINUATION = 200;
  const lines = text.split("\n");
  let openQuote: '"' | "'" | null = null;
  let remaining = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;

    if (openQuote) {
      lines[i] = SECRET_MASK;
      remaining -= 1;
      if (line.includes(openQuote) || remaining <= 0) openQuote = null;
      continue;
    }

    const match = ENV_LINE.exec(line);
    if (!match) continue;
    const [, prefix, key, sep, rest] = match;
    if (!SECRET_KEY.test(key!)) continue;

    const trimmed = rest!.trim();
    const quote = trimmed[0];
    if ((quote !== '"' && quote !== "'") || trimmed.slice(1).includes(quote)) continue;

    lines[i] = `${prefix}${key}${sep}${quote}${SECRET_MASK}`;
    openQuote = quote;
    remaining = MAX_CONTINUATION;
  }

  return lines.join("\n");
}

/** Samarkan `"KEY=nilai"` berkunci sensitif di dalam string JSON. */
function maskQuotedAssignments(text: string): string {
  return text.replace(QUOTED_ASSIGNMENT, (whole, key: string, value: string) =>
    SECRET_KEY.test(key) && value !== SECRET_MASK ? `"${key}=${SECRET_MASK}"` : whole,
  );
}

/**
 * Samarkan nilai rahasia di dalam teks (keluaran tool, argumen, atau log).
 * Idempoten: memanggilnya dua kali menghasilkan teks yang sama.
 */
export function redactSecrets(text: string): string {
  if (!text) return text;
  const lines = maskMultilineValues(text)
    .split("\n")
    .map(maskLine)
    .join("\n");
  return maskTokenValues(maskQuotedAssignments(lines));
}
