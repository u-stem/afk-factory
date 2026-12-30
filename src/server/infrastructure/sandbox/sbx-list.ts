import { z } from "zod";

import type { SandboxInfo } from "@/server/application/ports/run-sandbox";

// `sbx ls --json` のうち、使う所だけを読む。形は、sbx 0.57.0 で確かめた。
const listShape = z.array(
  z.object({
    name: z.string(),
    status: z.string(),
    cpus: z.number(),
    memory_mib: z.number(),
    created_at: z.iso.datetime({ offset: true }),
  }),
);

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * `sbx ls --json` の出力を読む。
 *
 * @param text 標準出力。
 * @returns VM の一覧。1件でも形が違えば undefined。読めた分だけを返すと、残っている VM を、ないものと取り違えるためである。
 */
export function parseSandboxList(
  text: string,
): readonly SandboxInfo[] | undefined {
  const parsed = listShape.safeParse(parseJson(text));
  if (!parsed.success) return undefined;
  return parsed.data.map((entry) => ({
    name: entry.name,
    running: entry.status === "running",
    cpus: entry.cpus,
    memoryMib: entry.memory_mib,
    createdAt: new Date(entry.created_at),
  }));
}
