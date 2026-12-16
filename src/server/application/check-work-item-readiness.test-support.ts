import {
  type CheckWorkItemReadiness,
  createCheckWorkItemReadiness,
} from "@/server/application/check-work-item-readiness";
import type { AgentRunner } from "@/server/application/ports/agent-runner";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import type { StageExtensions } from "@/server/domain/extension";
import { DEFAULT_FACTORY_SETTINGS } from "@/server/domain/factory-settings";
import { READINESS_FORMAT } from "@/server/infrastructure/agent/readiness";
import { systemClock } from "@/server/infrastructure/system-clock";
import { uuidV7IdGenerator } from "@/server/infrastructure/uuid-v7-id-generator";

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
 * 登録の前の確かめのユースケースを、本物の保存先と、偽のエージェントで組む。
 *
 * 入口のテストが使う。ログインは済み、利用の上限はなく、拡張と使い捨ての場所は、ファイルを書かない偽物にする。
 * 入力の検査と、プロダクトの引き方と、1つずつ流す決まりは、本物である。
 *
 * @param deps 保存先と、偽のエージェント。
 */
export function createReadinessForTest(deps: {
  readonly products: Pick<ProductRepository, "findById">;
  readonly runs: Pick<RunRepository, "listPaused">;
  readonly workItems: Pick<WorkItemRepository, "findById">;
  readonly agent: AgentRunner;
}): CheckWorkItemReadiness {
  return createCheckWorkItemReadiness({
    assembler: createWorkItemAssembler({
      products: deps.products,
      clock: systemClock,
      idGenerator: uuidV7IdGenerator,
    }),
    products: deps.products,
    status: {
      login: async () => ({ loggedIn: true, expiresAt: null }),
      lastRateLimit: () => null,
      recordRateLimit: () => {},
    },
    runs: deps.runs,
    workItems: deps.workItems,
    settings: { get: () => DEFAULT_FACTORY_SETTINGS },
    clock: systemClock,
    agent: deps.agent,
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
    format: READINESS_FORMAT,
    ids: uuidV7IdGenerator,
    log: () => {},
    logError: () => {},
  });
}
