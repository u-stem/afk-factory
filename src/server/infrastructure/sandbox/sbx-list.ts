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
    // フォルダを見せない VM(利用者が別の用途で作ったもの)には、欄がない。
    mounts: z.array(z.string()).optional(),
  }),
);

// `sbx template ls --json` のうち、使う所だけを読む。形は、sbx 0.57.0 で確かめた。
const templatesShape = z.array(
  z.object({ id: z.string(), repository: z.string(), tag: z.string() }),
);

// `sbx secret ls --json` のうち、使う所だけを読む。形は、sbx 0.57.0 で確かめた。
// VM を選ばずに使えるのは、`global` のものだけである。
const secretsShape = z.object({
  secrets: z.array(z.object({ scope: z.string(), name: z.string() })),
});

/** この Mac にあるひな形の1つ。名前は、`repository` と `tag` を `:` でつないだものである。 */
export type SbxTemplate = z.infer<typeof templatesShape>[number];

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

// 見せているフォルダの1つ。`<Mac のパス>:<VM のパス>` で、読むだけなら、後ろに `:ro` が付く。
function writablePathOf(mount: string): readonly string[] {
  const [path, , mode] = mount.split(":");
  return path === undefined || mode === "ro" ? [] : [path];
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
    writable: (entry.mounts ?? []).flatMap(writablePathOf),
  }));
}

/**
 * `sbx template ls --json` の出力を読む。
 *
 * @param text 標準出力。
 * @returns ひな形の一覧。1件でも形が違えば undefined。
 */
export function parseTemplateList(
  text: string,
): readonly SbxTemplate[] | undefined {
  return templatesShape.safeParse(parseJson(text)).data;
}

/**
 * `sbx secret ls --json` の出力を読む。値は、伏せてあっても読まない。
 *
 * @param text 標準出力。
 * @returns どの VM からも使えるログインの、サービスの名前。形が違えば undefined。
 */
export function parseSecretList(text: string): readonly string[] | undefined {
  const parsed = secretsShape.safeParse(parseJson(text));
  return parsed.data?.secrets
    .filter((entry) => entry.scope === "global")
    .map((entry) => entry.name);
}
