import {
  type CheckWorkItemReadiness,
  createCheckWorkItemReadiness,
} from "@/server/application/check-work-item-readiness";
import type { AgentRunner } from "@/server/application/ports/agent-runner";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import type { RunRepository } from "@/server/application/ports/run-repository";
import type { WorkItemRepository } from "@/server/application/ports/work-item-repository";
import { createToollessDepsForTest } from "@/server/application/toolless-judgement.test-support";
import { createWorkItemAssembler } from "@/server/application/work-item-assembler";
import { READINESS_FORMAT } from "@/server/infrastructure/agent/readiness";
import { systemClock } from "@/server/infrastructure/system-clock";
import { uuidV7IdGenerator } from "@/server/infrastructure/uuid-v7-id-generator";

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
    ...createToollessDepsForTest({
      agent: deps.agent,
      runs: deps.runs,
      workItems: deps.workItems,
    }),
    assembler: createWorkItemAssembler({
      products: deps.products,
      clock: systemClock,
      idGenerator: uuidV7IdGenerator,
    }),
    products: deps.products,
    format: READINESS_FORMAT,
    ids: uuidV7IdGenerator,
    log: () => {},
  });
}
