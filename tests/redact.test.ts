import { describe, expect, it } from "vitest";
import { SECRET_MASK, redactSecrets } from "../src/safety/redact.js";

const MASK = SECRET_MASK;

describe("redactSecrets: baris .env", () => {
  it("menyamarkan nilai untuk key yang menandakan rahasia", () => {
    const input = [
      "GEMINI_API_KEY=AIzaSyD-abcdefghijklmnopqrstuvwxyz012345",
      "OPENAI_API_KEY=abc123",
      "DB_PASSWORD=hunter2",
      "STRIPE_SECRET_KEY=xyz",
      "CLIENT_SECRET=shhh",
      "AUTH_TOKEN=abc",
    ].join("\n");
    const out = redactSecrets(input);
    expect(out).toBe(
      [
        `GEMINI_API_KEY=${MASK}`,
        `OPENAI_API_KEY=${MASK}`,
        `DB_PASSWORD=${MASK}`,
        `STRIPE_SECRET_KEY=${MASK}`,
        `CLIENT_SECRET=${MASK}`,
        `AUTH_TOKEN=${MASK}`,
      ].join("\n"),
    );
  });

  it("mempertahankan nama key dan gaya kutip", () => {
    expect(redactSecrets(`API_KEY="a b c"`)).toBe(`API_KEY="${MASK}"`);
    expect(redactSecrets(`export TOKEN='abc'`)).toBe(`export TOKEN='${MASK}'`);
  });

  it("tidak menyentuh nilai yang bukan rahasia", () => {
    const input = [
      "NODE_ENV=production",
      "PORT=3000",
      "MAX_TOKENS=4096",
      "BASE_URL=${API_URL}",
      "PUBLIC_MODE=true",
    ].join("\n");
    expect(redactSecrets(input)).toBe(input);
  });

  it("menyamarkan kredensial di dalam URL walau nama key tidak menandakan rahasia", () => {
    expect(redactSecrets("DATABASE_URL=postgres://user:s3cret@localhost:5432/app")).toBe(
      `DATABASE_URL=postgres://user:${MASK}@localhost:5432/app`,
    );
    expect(redactSecrets("REDIS_URL=redis://:s3cret@localhost:6379")).toBe(
      `REDIS_URL=redis://:${MASK}@localhost:6379`,
    );
  });

  it("tidak menyamarkan referensi variabel", () => {
    expect(redactSecrets("API_KEY=${OTHER_KEY}")).toBe("API_KEY=${OTHER_KEY}");
  });

  it("idempoten", () => {
    const once = redactSecrets("OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz\nDB_PASSWORD=abc");
    expect(redactSecrets(once)).toBe(once);
  });
});

describe("redactSecrets: nilai rahasia di luar baris .env", () => {
  it("menyamarkan token yang dikenal", () => {
    for (const token of [
      "sk-abcdefghijklmnopqrstuvwxyz012345",
      "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
      "github_pat_abcdefghijklmnopqrstuvwxyz_0123456789",
      "xoxb-1234567890-abcdefghijkl",
      "AKIAIOSFODNN7EXAMPLE",
      "AIzaSyD-abcdefghijklmnopqrstuvwxyz012345",
      "npm_abcdefghijklmnopqrstuvwxyz0123456789",
      "hf_abcdefghijklmnopqrstuvwxyz0123456789",
      "sk_live_abcdefghijkl",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    ]) {
      expect(redactSecrets(`nilai: ${token} selesai`), token).toBe(`nilai: ${MASK} selesai`);
    }
  });

  it("menyamarkan blok private key", () => {
    const pem = [
      "-----BEGIN RSA PRIVATE KEY-----",
      "MIIEpAIBAAKCAQEA1234567890",
      "abcdefghijklmnop",
      "-----END RSA PRIVATE KEY-----",
    ].join("\n");
    const out = redactSecrets(`kunci:\n${pem}\nselesai`);
    expect(out).toContain("-----BEGIN RSA PRIVATE KEY-----");
    expect(out).toContain("-----END RSA PRIVATE KEY-----");
    expect(out).not.toContain("MIIEpAIBAAKCAQEA");
    expect(out).toContain(MASK);
  });

  it("menyamarkan header otorisasi dan argumen CLI", () => {
    expect(redactSecrets("Authorization: Bearer abcdefghijklmnopqrstuvwxyz")).toBe(
      `Authorization: Bearer ${MASK}`,
    );
    expect(redactSecrets("curl --password=hunter2 http://x")).toBe(`curl --password=${MASK} http://x`);
  });

  it("menyamarkan nilai JSON berkunci sensitif", () => {
    expect(redactSecrets(`{"api_key": "abc123", "name": "x"}`)).toBe(
      `{"api_key": "${MASK}", "name": "x"}`,
    );
  });

  it("menyamarkan env di dalam string JSON (mis. docker inspect)", () => {
    expect(redactSecrets(`"Env": ["PATH=/usr/bin", "GEMINI_API_KEY=abc123"]`)).toBe(
      `"Env": ["PATH=/usr/bin", "GEMINI_API_KEY=${MASK}"]`,
    );
  });

  it("menyamarkan URL berkredensial pada baris config bergaya git", () => {
    expect(redactSecrets("remote.origin.url=https://user:ghp_abcdefghijklmnopqrstuvwxyz@github.com/x/y")).toBe(
      `remote.origin.url=https://user:${MASK}@github.com/x/y`,
    );
  });

  it("menyamarkan nilai berkutip yang membentang beberapa baris", () => {
    const input = [
      'PRIVATE_KEY="-----BEGIN RSA PRIVATE KEY-----',
      "MIIEowIBAAKCAQEA1234567890",
      '-----END RSA PRIVATE KEY-----"',
      "NODE_ENV=production",
    ].join("\n");
    const out = redactSecrets(input);
    expect(out).not.toContain("MIIEowIBAAKCAQEA");
    expect(out).not.toContain("-----END RSA PRIVATE KEY-----");
    expect(out).toContain("NODE_ENV=production");
  });

  it("membiarkan kode biasa apa adanya", () => {
    const code = [
      "export function readFile(path) {",
      "  const content = await fs.readFile(path, 'utf8');",
      "  return content;",
      "}",
      "const total = price * 2;",
    ].join("\n");
    expect(redactSecrets(code)).toBe(code);
  });
});
