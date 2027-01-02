import type { AgentRunner } from "@/server/application/ports/agent-runner";
import type { ToollessJudgementDeps } from "@/server/application/toolless-judgement";
import type { StageExtensions } from "@/server/domain/extension";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { systemClock } from "@/server/infrastructure/system-clock";

// 指示も部品も持たない本体。ファイルは書かないので、中身は何でもよい。
const EMPTY_STAGE: StageExtensions = {
  stage: "factory",
  sha: null,
  instructions: [],
  skills: [],
  agents: [],
  mcpServers: {},
  allow: [],
  deny: [],
  reserved: [],
  skipped: [],
};

/**
 * 道具を渡さない判断の起動の保存先とポートを、偽物で組む。
 *
 * ログインは済み、利用の上限はなく、一時停止の実行もない。
 * 拡張と使い捨ての場所は、ファイルを書かない偽物にする。
 * 記録したいポートや、変えたい振る舞いは、`overrides` で差し替える。
 *
 * @param overrides 差し替えるポート。エージェントは必ず渡す。
 */
export function createToollessDepsForTest(
  overrides: Partial<ToollessJudgementDeps> & { readonly agent: AgentRunner },
): ToollessJudgementDeps {
  return {
    status: {
      login: async () => ({ loggedIn: true, expiresAt: null }),
      lastRateLimit: () => null,
      recordRateLimit: () => {},
    },
    runs: { listPaused: () => [] },
    workItems: { findById: () => undefined },
    codexLogin: { check: async () => "logged_in" },
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    clock: systemClock,
    hold: { active: () => false },
    inFlight: { begin: () => () => {} },
    extensions: {
      writeBundled: async (dir) => ({
        dir: `${dir}/ext`,
        expected: {
          tools: [],
          disallowedTools: [],
          mcpServers: [],
          pluginName: "afk",
          skills: [],
          agents: [],
          permissionMode: "bypassPermissions",
        },
        record: [],
        findChange: async () => undefined,
      }),
    },
    scratch: {
      open: async () => ({
        dir: "/scratch/one",
        logFile: "/scratch/one/agent.jsonl",
        remove: async () => {},
      }),
    },
    factoryStage: EMPTY_STAGE,
    logError: () => {},
    ...overrides,
  };
}
