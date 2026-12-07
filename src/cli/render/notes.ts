import type { Run, WorkItemSummary } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import {
  FAILURE_TEXTS,
  PAUSE_TEXTS,
  PHASE_LABELS,
  START_BLOCKER_LABELS,
} from "@/cli/labels";
import { formatReleaseTime } from "@/cli/lib/date-format";
import { formatMinutes } from "@/cli/lib/duration";

type RunSummary = NonNullable<WorkItemSummary["run"]>;

/**
 * 実行の段階を書く。直しの段階では、何回目かを添える(`直し 1`)。
 *
 * ファクトリーの状態を読まないので、直しの上限(`直し 1/2` の分母)は書かない。
 *
 * @param run 実行の段階と、直しに入った回数。
 */
export function phaseText(run: Pick<Run, "phase" | "fixCount">): string {
  return run.phase === "fixing"
    ? `${PHASE_LABELS.fixing} ${run.fixCount}`
    : PHASE_LABELS[run.phase];
}

// 待機中の項目に着手できない理由と、一時停止の項目を再開できない理由の文。
function startBlockerText(
  item: Pick<WorkItemSummary, "status" | "startBlocker">,
): string | undefined {
  return (item.status === "todo" || item.status === "paused") &&
    item.startBlocker !== null
    ? START_BLOCKER_LABELS[item.startBlocker]
    : undefined;
}

/**
 * 一時停止の理由の文を決める。
 *
 * 「再開」を押した後は、理由の代わりに、再開を待っていることを出す。
 * 利用者が止めた一時停止は、「再開」を押すまで文を出さない。止めた本人には、言わなくても分かるため。
 * 利用の上限のときは、解除の時刻を添える。
 *
 * @param run 一時停止の理由、解除の時刻(ISO 8601)、「再開」を押したか。
 * @param env 今の時刻と時間帯。
 * @returns 理由の文。文を出さないときは undefined。
 */
export function pauseText(
  run: Pick<RunSummary, "pauseReason" | "resumesAt" | "resumeRequested">,
  env: Pick<RenderEnv, "now" | "timeZone">,
): string | undefined {
  if (run.pauseReason === null) return undefined;
  if (run.resumeRequested) return "再開を待っています";
  if (run.pauseReason === "user") return undefined;
  const reason = PAUSE_TEXTS[run.pauseReason];
  return run.resumesAt === null
    ? reason
    : `${reason} · ${formatReleaseTime(new Date(run.resumesAt), env.now, env.timeZone)} に解除`;
}

/**
 * 項目が進まない理由の文を決める。失敗は失敗の理由、待機中は着手できない理由、一時停止は一時停止の理由である。
 *
 * 一時停止でも、リポジトリを使えずに再開できなければ、その理由を先に出す。
 *
 * @param item 作業項目の状態、今の実行の要約、着手できない理由。
 * @param env 今の時刻と時間帯。
 * @returns 理由の文。進まない項目でなければ undefined。
 */
export function stallReason(
  item: Pick<WorkItemSummary, "status" | "run" | "startBlocker">,
  env: Pick<RenderEnv, "now" | "timeZone">,
): string | undefined {
  const { run } = item;
  switch (item.status) {
    case "failed":
      return run === null || run.failureKind === null
        ? undefined
        : FAILURE_TEXTS[run.failureKind];
    case "paused":
      return (
        startBlockerText(item) ??
        (run === null ? undefined : pauseText(run, env))
      );
    case "todo":
      return startBlockerText(item);
    case "running":
    case "in_review":
    case "done":
    case "canceled":
    case "on_hold":
      return undefined;
  }
}

/**
 * 一覧の行の下に添える1行を決める。
 *
 * 進行中は段階と経った時間、確認待ちは PR の番号、利用者が止めた一時停止は止まった段階と動いていた時間、
 * ほかは進まない理由である。画面の一覧の行の2行目と同じ内容である。
 *
 * @param item 一覧の1件。
 * @param env 今の時刻と時間帯。
 * @returns 添える文。添えるものがなければ undefined。
 */
export function rowNote(
  item: Pick<WorkItemSummary, "status" | "run" | "startBlocker">,
  env: Pick<RenderEnv, "now" | "timeZone">,
): string | undefined {
  const { run } = item;
  if (item.status === "running") {
    if (run === null) return undefined;
    const elapsed =
      env.now.getTime() - Date.parse(run.startedAt) - run.pausedMs;
    return `${phaseText(run)} · ${formatMinutes(elapsed)}`;
  }
  if (item.status === "in_review") {
    return run === null || run.prNumber === null
      ? undefined
      : `PR #${run.prNumber}`;
  }
  const stalled = stallReason(item, env);
  if (stalled !== undefined) return stalled;
  if (
    item.status === "paused" &&
    run !== null &&
    run.pauseReason === "user" &&
    !run.resumeRequested
  ) {
    return `${phaseText(run)} · ${formatMinutes(run.activeMs)}`;
  }
  return undefined;
}
