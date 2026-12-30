/**
 * エージェントの起動の記録の見本。作業ログの起動の見出しのモデルと費用、指定と違うもので動いた回の見出しの下の行、`afktory show` の実行の行に写る。
 *
 * 文が書き分ける状態のうち、終わった実行で起きるものを、1つずつ足す。起動中の状態は、進行中の実行を書けないので、見せられない。
 * 記録のない実行も残す。行が出ないことを見せるため。
 */

import { FAKE_CLAUDE_VERSION } from "@tools/fakes/fake-claude";

import type { CallTotal } from "@/server/domain/run-cost";
import type { RunLaunch } from "@/server/domain/run-launch";
import type { LaunchLabel } from "@/server/domain/work-log";
import { createSqliteAgentApiCallRepository } from "@/server/infrastructure/db/sqlite-agent-api-call-repository";
import { createSqliteRunLaunchRepository } from "@/server/infrastructure/db/sqlite-run-launch-repository";

import type { ShowcaseContext } from "./context";

const OPUS = "claude-opus-5-6";
const SONNET = "claude-sonnet-5-6";
const HAIKU = "claude-haiku-5-5";

type Launch = Pick<
  RunLaunch,
  "label" | "requestedModel" | "requestedEffort"
> & {
  /** 呼んだモデルと、実際の effort と、費用(米ドル)。空なら、記録が届かなかった起動にする。 */
  readonly calls: readonly (readonly [
    model: string,
    effort: string | null,
    costUsd: number,
  ])[];
  /** `system/init` が知らせたモデル。 */
  readonly model: string;
  /** 作業ログの起動の印と結ぶ鍵。持つ起動は、呼び出しの記録(`run_api_calls`)も足すので、作業ログの見出しに、モデルと費用が出る。 */
  readonly key?: string;
};

/** 作業ごとに違うモデルで動いた、修正の実行の起動。作業ログの起動の印も、同じ名前と鍵で書く。 */
export const REVISED_LAUNCHES = [
  {
    label: "implementing",
    key: "00000000-0000-4000-8000-000000000001",
    requestedModel: "opus",
    requestedEffort: "high",
    model: OPUS,
    calls: [
      [OPUS, "high", 0.37],
      [HAIKU, null, 0.02],
    ],
  },
  {
    label: "replying",
    key: "00000000-0000-4000-8000-000000000002",
    requestedModel: "sonnet",
    requestedEffort: "high",
    model: SONNET,
    calls: [[SONNET, "high", 0.1]],
  },
  {
    label: "claim_checking",
    key: "00000000-0000-4000-8000-000000000003",
    requestedModel: "sonnet",
    requestedEffort: "high",
    model: SONNET,
    calls: [[SONNET, "high", 0.14]],
  },
] as const satisfies readonly (Launch & {
  readonly label: LaunchLabel;
  readonly key: string;
})[];

// 実行の鍵ごとの起動。費用の合計は、実行の費用(`implementation.ts`)を超えない。
const LAUNCHES: Readonly<Record<string, readonly Launch[]>> = {
  // 指定なし。補助の呼び出しは、effort を持たない。費用の内訳には、混ざった工程と、記録のない工程と、内訳の記録のない分が出る。
  "review-1": [
    {
      label: "implementing",
      requestedModel: null,
      requestedEffort: null,
      model: OPUS,
      calls: [
        [OPUS, "medium", 2.3],
        [HAIKU, null, 0.3],
      ],
    },
    {
      label: "fixing",
      requestedModel: null,
      requestedEffort: null,
      model: OPUS,
      calls: [[OPUS, "medium", 0.35]],
    },
    {
      label: "pre_reviewing",
      requestedModel: null,
      requestedEffort: null,
      model: OPUS,
      calls: [[OPUS, "medium", 0.25]],
    },
    {
      label: "claim_checking",
      requestedModel: null,
      requestedEffort: null,
      model: OPUS,
      calls: [],
    },
  ],
  // 指定したが、直しだけが違う effort で動いた。
  "failed-1": [
    {
      label: "implementing",
      requestedModel: "opus",
      requestedEffort: "high",
      model: OPUS,
      calls: [[OPUS, "high", 1.4]],
    },
    {
      label: "fixing",
      requestedModel: "opus",
      requestedEffort: "high",
      model: OPUS,
      calls: [[OPUS, "medium", 0.6]],
    },
  ],
  // 指定したが、実際の値の記録がない。
  "failed-2": [
    {
      label: "implementing",
      requestedModel: "opus",
      requestedEffort: "high",
      model: OPUS,
      calls: [],
    },
  ],
  // 指定も、実際の値の記録もない。
  "setup-1": [
    {
      label: "implementing",
      requestedModel: null,
      requestedEffort: null,
      model: SONNET,
      calls: [],
    },
  ],
  // 指定どおり。
  "merged-1": [
    {
      label: "implementing",
      requestedModel: "opus",
      requestedEffort: "high",
      model: OPUS,
      calls: [[OPUS, "high", 1.8]],
    },
  ],
  // モデルも effort も、指定と違う。
  "closed-1": [
    {
      label: "implementing",
      requestedModel: "opus",
      requestedEffort: "high",
      model: SONNET,
      calls: [[SONNET, "medium", 2.2]],
    },
  ],
};

function totalOf([model, effort, costUsd]: Launch["calls"][number]): CallTotal {
  return {
    model,
    effort,
    requests: 12,
    failures: 0,
    costMicros: Math.round(costUsd * 1_000_000),
  };
}

/**
 * 1つの実行に、起動の記録を足す。鍵を持つ起動には、モデルの呼び出しの記録も足す。
 *
 * @param context 見本を書く道具。実行を、先に足しておく。
 * @param runKey 実行の鍵。
 * @param launches 起動した順の見本。
 */
export function addLaunches(
  context: ShowcaseContext,
  runKey: string,
  launches: readonly Launch[],
): void {
  const repository = createSqliteRunLaunchRepository(context.db);
  const apiCalls = createSqliteAgentApiCallRepository(context.db);
  const runId = context.runId(runKey);
  const startedAt = context.runs.findById(runId)?.startedAt ?? context.now;
  for (const { calls, key, ...launch } of launches) {
    repository.add(
      {
        ...launch,
        runId,
        claudeCodeVersion: FAKE_CLAUDE_VERSION,
        initializedAt: startedAt,
        telemetryKey: key ?? null,
        usedModels:
          calls.length === 0 ? null : [...new Set(calls.map(([m]) => m))],
        callTotals: calls.map(totalOf),
      },
      { sessionId: `showcase-launch-${runKey}`, toolSet: "work" },
    );
    if (key === undefined) continue;
    apiCalls.addAll(
      runId,
      key,
      calls.map(([model, effort, costUsd], sequence) => ({
        kind: "request",
        sequence,
        occurredAt: startedAt.getTime(),
        model,
        querySource: "sdk",
        effort,
        agentId: null,
        costUsdMicros: Math.round(costUsd * 1_000_000),
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
        contextWindowSize: null,
        durationMs: null,
        statusCode: null,
        errorType: null,
      })),
    );
  }
}

/**
 * 実装の流れの実行に、起動の記録を足す。
 *
 * @param context 見本を書く道具。実装の流れの実行(`seedImplementation`)を、先に足しておく。
 */
export function seedLaunches(context: ShowcaseContext): void {
  for (const [runKey, launches] of Object.entries(LAUNCHES)) {
    addLaunches(context, runKey, launches);
  }
}
