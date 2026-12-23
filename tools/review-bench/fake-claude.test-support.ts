/**
 * 比べる道具のテストが起こす、偽の claude。
 *
 * 引数は、台本のファイルと、本物に渡る引数である。受けた引数と環境変数は、台本の隣の `calls` に、1回1ファイルで残す。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  answersInText,
  initEvent,
  parseClaudeArgs,
  resultEvent,
} from "@tools/fakes/fake-claude";
import { placeFakeCommand } from "@tools/test-support/fake-command.test-support";
import { z } from "zod";

const scenarioSchema = z.object({
  /** 報告の文。 */
  report: z.string(),
  /** 判定の答え。 */
  judgement: z.unknown(),
  /** 読む起動が `Read` で読むファイル。 */
  reads: z.string().optional(),
  /** 真なら、読む起動が、金額を知らせずに終わる。 */
  dies: z.boolean().optional(),
});

/** 偽の claude の台本。 */
export type Scenario = z.input<typeof scenarioSchema>;

const callSchema = z.object({
  kind: z.enum(["read", "report", "judge"]),
  args: z.array(z.string()),
  cwd: z.string(),
  hasGit: z.boolean(),
  cache: z.string().nullable(),
  login: z.string().nullable(),
});

/** 偽の claude が受けた、1回の呼び出し。 */
export type FakeCall = z.infer<typeof callSchema>;

/**
 * 偽の claude を置く。
 *
 * @param folder 置く一時フォルダ。
 * @param scenario 台本。
 * @returns `command` は置いたコマンド。`calls` は、受けた呼び出しを読む関数。
 */
export async function placeFakeClaude(folder: string, scenario: Scenario) {
  const file = join(folder, "scenario.json");
  const callsDir = join(folder, "calls");
  mkdirSync(callsDir);
  await Bun.write(file, JSON.stringify(scenario));
  return {
    command: placeFakeCommand(
      join(folder, "claude"),
      `exec '${process.execPath}' '${import.meta.path}' '${file}' "$@"`,
    ),
    calls: (): FakeCall[] =>
      readdirSync(callsDir).map((name) =>
        callSchema.parse(
          JSON.parse(readFileSync(join(callsDir, name), "utf8")),
        ),
      ),
  };
}

function emit(event: unknown): void {
  console.log(JSON.stringify(event));
}

async function main(): Promise<void> {
  const [file = "", ...args] = Bun.argv.slice(2);
  const scenario = scenarioSchema.parse(await Bun.file(file).json());
  const call = parseClaudeArgs(args);
  if (call.kind !== "print") throw new Error("unsupported call");
  const kind =
    call.jsonSchema !== null
      ? "judge"
      : answersInText(call)
        ? "report"
        : "read";
  const record: FakeCall = {
    kind,
    args,
    cwd: process.cwd(),
    hasGit: existsSync(".git"),
    cache: process.env.FORCE_PROMPT_CACHING_5M ?? null,
    login: process.env.CLAUDE_CONFIG_DIR ?? null,
  };
  await Bun.write(
    join(dirname(file), "calls", `${process.pid}.json`),
    JSON.stringify(record),
  );
  const sessionId = call.resume ?? crypto.randomUUID();
  const plugin = call.pluginDir ?? "";
  const skills = join(plugin, "skills");
  emit(
    initEvent(sessionId, call, {
      mcpServers: [],
      plugin: { name: "afk", path: plugin },
      skills: existsSync(skills)
        ? readdirSync(skills).map((name) => `afk:${name}`)
        : [],
      agents: [],
    }),
  );
  if (kind === "read" && scenario.dies === true) process.exit(1);
  if (kind === "read" && scenario.reads !== undefined) {
    const id = "toolu_1";
    const input = { file_path: scenario.reads };
    emit({
      type: "assistant",
      message: {
        role: "assistant",
        content: [{ type: "tool_use", id, name: "Read", input }],
      },
    });
    emit({
      type: "user",
      message: {
        role: "user",
        content: [{ type: "tool_result", tool_use_id: id, content: "" }],
      },
    });
  }
  emit(
    resultEvent({
      sessionId,
      // 報告の起動は、読む起動の $0.5 を含む累計を知らせる。
      totalCostUsd: { read: 0.5, report: 0.75, judge: 0.125 }[kind],
      text: kind === "report" ? scenario.report : "Done.",
      structuredOutput: kind === "judge" ? scenario.judgement : null,
      modelUsage: {},
    }),
  );
}

if (import.meta.main) await main();
