import type { FactoryHold } from "@/server/application/factory-hold";
import { listOccupiedRuns } from "@/server/application/occupied-runs";
import type { Clock } from "@/server/application/ports/clock";
import type { FactoryStatus } from "@/server/application/ports/factory-status";
import type { PausedRun } from "@/server/application/ports/run-repository";
import { autoRunIdle, usageIdle } from "@/server/application/start-conditions";
import type { StartIdleReason } from "@/server/application/start-state";
import type { UpdateRun } from "@/server/application/update-run";
import type { FactorySettings } from "@/server/domain/factory-settings";

// 着手しなかった理由ごとの、決める所。
// - `gate`: `factoryStopsOf` が決め、着手の確かめが、ログインを読む前に見る
// - `usage`: `factoryStopsOf` が決め、着手の確かめが、設定のファイルを読んだ後に見る
// - `probed`: 外のコマンドを動かして確かめる。読むたびに動かせないので、`factoryStopsOf` は答えない
// - `work`: 始める作業の側の理由
// 理由を足すと、ここで分けるまで型検査が通らない。`gate` か `usage` に足すと、止めているものを答える側(`pull-request-waits.ts`、`finding-fix-progress.ts`、`continuation-wait.ts`)も、扱うまで通らない。
const REASON_SCOPES = {
  held: "gate",
  auto_run_off: "gate",
  update_pending: "gate",
  busy: "gate",
  usage_limited: "usage",
  usage_threshold: "usage",
  not_logged_in: "probed",
  login_expired: "probed",
  codex_not_logged_in: "probed",
  gh_not_logged_in: "probed",
  leak_scanner_missing: "probed",
  gh_missing: "probed",
  gh_timeout: "probed",
  gh_network: "probed",
  gh_rate_limited: "probed",
  gh_unexpected: "probed",
  gh_token_rejected: "probed",
  review_backlog: "work",
  nothing_to_start: "work",
} as const satisfies Record<
  StartIdleReason,
  "gate" | "usage" | "probed" | "work"
>;

type ReasonIn<Scope extends "gate" | "usage"> = {
  [Reason in StartIdleReason]: (typeof REASON_SCOPES)[Reason] extends Scope
    ? Reason
    : never;
}[StartIdleReason];

/** 新しい作業を始めない、ファクトリー全体の理由。 */
export type FactoryStop = ReasonIn<"gate" | "usage">;

/**
 * 新しい作業を始めない、ファクトリー全体の理由を、当たるものすべて並べる。
 *
 * 着手の確かめと、確認待ちの PR を止めているものの答え(`pull-request-waits.ts`)と、指摘の修正の待ち(`finding-fix-progress.ts`)と、続きの待ち(`continuation-wait.ts`)が、この1つの関数を使う。
 * 着手の確かめは、`gate` と `usage` の理由を別の段で見るので、最初の1つではなく、すべてを返す。
 * ログインと道具の確かめは、読むたびに claude と gh を動かすことになるので、ここでは答えない。読む口を引数に持たず、同期で返すのは、そのためである。
 * `update_pending` は、動いている実行の有無を見ない。なければ、着手の確かめが先に予約して、`held` で終わるため。
 *
 * @param deps 記録とメモリだけを読む口。
 * @param work `humanWork` は、人が頼んだ作業か。`settings` と `paused`(生きている一時停止の実行)は、呼ぶ側が読んだ値。
 * @returns 始めない理由。並びは、言う順である。なければ空。
 */
export function factoryStopsOf(
  deps: {
    readonly hold: Pick<FactoryHold, "active">;
    readonly update: Pick<UpdateRun, "canReserveAutomatic">;
    readonly status: Pick<FactoryStatus, "lastRateLimit">;
    readonly clock: Clock;
  } & Parameters<typeof listOccupiedRuns>[0],
  work: {
    readonly humanWork: boolean;
    readonly settings: FactorySettings;
    readonly paused: readonly PausedRun[];
  },
): readonly FactoryStop[] {
  const { humanWork, settings, paused } = work;
  const stops: readonly (FactoryStop | undefined)[] = [
    usageIdle({
      rateLimit: deps.status.lastRateLimit(),
      settings,
      paused,
      human: humanWork,
      now: deps.clock.now(),
    }),
    deps.hold.active() ? "held" : undefined,
    autoRunIdle({ autoRun: settings.autoRun, humanWork }),
    deps.update.canReserveAutomatic() ? "update_pending" : undefined,
    listOccupiedRuns(deps).length >= settings.parallelRuns ? "busy" : undefined,
  ];
  return stops.flatMap((stop) => (stop === undefined ? [] : [stop]));
}

/**
 * 並びから、着手の確かめがログインを読む前に見る理由の、先頭を取り出す。
 *
 * @param stops `factoryStopsOf` の答え。
 * @returns 理由。なければ undefined。
 */
export function gateStopOf(
  stops: readonly FactoryStop[],
): ReasonIn<"gate"> | undefined {
  return stops.find(
    (stop): stop is ReasonIn<"gate"> => REASON_SCOPES[stop] === "gate",
  );
}

/**
 * 並びから、利用の理由を取り出す。
 *
 * @param stops `factoryStopsOf` の答え。
 * @returns 理由。なければ undefined。
 */
export function usageStopOf(
  stops: readonly FactoryStop[],
): ReasonIn<"usage"> | undefined {
  return stops.find(
    (stop): stop is ReasonIn<"usage"> => REASON_SCOPES[stop] === "usage",
  );
}
