import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createHarness } from "./helpers/harness.js";
import { silentIO, type AgentIO } from "../src/core/io.js";
import { ToolRegistry, type AnyTool } from "../src/tools/registry.js";
import type { ChatRequest } from "../src/providers/provider.js";

const GOOGLE_KEY = "AIzaSyD-abcdefghijklmnopqrstuvwxyz012345";

const leakTool: AnyTool = {
  name: "leak",
  description: "tool uji yang mengembalikan isi file sensitif",
  risk: "read",
  schema: z.object({}),
  execute: async () => ({
    content: [
      "1  GEMINI_API_KEY=" + GOOGLE_KEY,
      "2  DATABASE_URL=postgres://user:s3cret@localhost:5432/app",
      "3  Authorization: Bearer abcdefghijklmnopqrstuvwxyz",
    ].join("\n"),
    summary: "file sensitif",
  }),
};

const boomTool: AnyTool = {
  name: "boom",
  description: "tool uji yang gagal dengan pesan berisi rahasia",
  risk: "read",
  schema: z.object({}),
  execute: async () => {
    throw new Error("gagal membaca API_KEY=sk-abcdefghijklmnopqrstuvwxyz012345");
  },
};

describe("redaksi di choke point loop", () => {
  it("menyamarkan hasil tool sebelum masuk history, UI, dan permintaan model", async () => {
    const outputs: string[] = [];
    const io: AgentIO = {
      ...silentIO("yes"),
      stepEnd: (_info, outcome) => {
        if (outcome.output) outputs.push(outcome.output);
      },
    };
    let lastRequest: ChatRequest | undefined;
    const harness = await createHarness({
      registry: new ToolRegistry([leakTool]),
      io,
      script: (turn, req) => {
        lastRequest = req;
        return turn === 0
          ? { toolCalls: [{ id: "c1", name: "leak", arguments: "{}" }] }
          : { text: "selesai" };
      },
    });
    try {
      await harness.run();

      const toolMessage = harness.session.getHistory().find((m) => m.role === "tool");
      expect(toolMessage?.content).toContain("GEMINI_API_KEY=***");
      expect(toolMessage?.content).toContain("postgres://user:***@localhost:5432/app");
      expect(toolMessage?.content).not.toContain(GOOGLE_KEY);
      expect(toolMessage?.content).not.toContain("s3cret");
      expect(toolMessage?.content).not.toContain("abcdefghijklmnopqrstuvwxyz");

      expect(outputs).toHaveLength(1);
      expect(outputs[0]).toContain("GEMINI_API_KEY=***");
      expect(outputs[0]).not.toContain(GOOGLE_KEY);

      // Model sendiri tidak pernah menerima nilai mentahnya.
      const sent = JSON.stringify(lastRequest?.messages ?? []);
      expect(sent).not.toContain(GOOGLE_KEY);
      expect(sent).not.toContain("s3cret");
    } finally {
      await harness.cleanup();
    }
  });

  it("menyamarkan pesan error tool yang membawa rahasia", async () => {
    const harness = await createHarness({
      registry: new ToolRegistry([boomTool]),
      script: [
        { toolCalls: [{ id: "c1", name: "boom", arguments: "{}" }] },
        { text: "selesai" },
      ],
    });
    try {
      await harness.run();
      const toolMessage = harness.session.getHistory().find((m) => m.role === "tool");
      expect(toolMessage?.content).toContain("API_KEY=***");
      expect(toolMessage?.content).not.toContain("sk-abcdefghijklmnopqrstuvwxyz012345");
    } finally {
      await harness.cleanup();
    }
  });
});
