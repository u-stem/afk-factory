// レビューと判定の起動に共通の用意。起動の引数と環境変数は、本番の `createClaudeRunner` が作る。

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import type {
  AgentOutcome,
  AgentRequest,
  AgentRunner,
} from "@/server/application/ports/agent-runner";
import type { WrittenExtensions } from "@/server/application/ports/extension-store";
import { mergeExtensions } from "@/server/domain/extension";
import { ON_MAC } from "@/server/domain/run-place";
import { createClaudeRunner } from "@/server/infrastructure/agent/claude-runner";
import {
  createExtensionStore,
  FACTORY_STAGE,
} from "@/server/infrastructure/agent/extension-files";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { systemClock } from "@/server/infrastructure/system-clock";

/** エージェントを起こすもの。 */
export type BenchAgent = {
  readonly runner: AgentRunner;
  readonly extensions: WrittenExtensions;
  /** 判定の起動の作業のフォルダ。空である。 */
  readonly emptyDir: string;
};

/**
 * エージェントを起こす用意をする。
 *
 * 渡す拡張は、作業ツリーの本体の段だけである。リポジトリとプロダクトの拡張は渡さない。
 *
 * @param options `command` は claude のパスか名前。`loginDir` はファクトリー専用のログインのフォルダ。`folder` は一時フォルダ。
 * @throws 拡張を重ねられないとき。
 */
export async function createBenchAgent(options: {
  readonly command: string;
  readonly loginDir: string;
  readonly folder: string;
  readonly registry: ProcessRegistry;
}): Promise<BenchAgent> {
  const { command, loginDir, folder, registry } = options;
  const emptyGhConfig = join(folder, "gh-empty");
  const emptyDir = join(folder, "judge");
  mkdirSync(emptyGhConfig);
  mkdirSync(emptyDir);
  const merged = mergeExtensions([FACTORY_STAGE]);
  if (!merged.ok) throw new Error("The extensions cannot be merged");
  return {
    runner: createClaudeRunner({
      command,
      loginDir,
      emptyGhConfig,
      runsDir: folder,
      env: process.env,
      clock: systemClock,
      registry,
      log: (message) => console.error(message),
    }),
    extensions: await createExtensionStore().writeBundled(folder, merged.value),
    emptyDir,
  };
}

/**
 * エージェントを1回起こす。拡張のファイルが、書いた後に変わっていれば、起こさずに投げる。
 *
 * @param agent エージェントを起こすもの。
 * @param request 起動ごとに変わる値。
 */
export async function launch(
  agent: BenchAgent,
  request: Pick<
    AgentRequest,
    | "cwd"
    | "prompt"
    | "expected"
    | "model"
    | "budgetUsd"
    | "timeoutMs"
    | "resumeSessionId"
    | "persistSession"
    | "jsonSchema"
    | "readOnly"
    | "logFile"
  > &
    Partial<Pick<AgentRequest, "denyToolCalls" | "readableFiles">>,
): Promise<AgentOutcome> {
  const changed = await agent.extensions.findChange();
  if (changed !== undefined) {
    throw new Error(`The extension file ext/${changed} changed`);
  }
  return agent.runner.run({
    ...request,
    // 本番も、PR 前のレビューは Mac で動かす。
    place: ON_MAC,
    extensionDir: agent.extensions.dir,
    // 測るのは PR 前のレビューなので、本番の役割を持つセッションと同じ届け先にする。
    audience: "read",
    // 本番は設定の effort を渡す。その違いは docs/development/review-bench.md の「測れないもの」にある。
    effort: null,
    launchLabel: null,
    launchKey: null,
    telemetry: null,
    onInit: () => undefined,
    // 止めるときは、起動を登録した `registry` が止める。
    signal: new AbortController().signal,
  });
}

/**
 * 起動が知らせた、セッションの累計の金額を読む。
 *
 * @param outcome 起動の結果。
 * @returns 米ドル。知らせなければ null。
 */
export function totalCostOf(outcome: AgentOutcome): number | null {
  return outcome.kind === "extension_mismatch" ? null : outcome.totalCostUsd;
}
