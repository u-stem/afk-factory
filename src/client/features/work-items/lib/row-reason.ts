import { childrenHoldText } from "@/shared/children-progress-text";
import type { FactoryWait, FindingFixWait } from "@/shared/finding-fix-text";
import {
  phaseText,
  type RowNote,
  rowNoteOf,
  stallReasonText,
} from "@/shared/run-labels";
import { startAfterText } from "@/shared/start-after-text";

/** 理由を決める材料。一覧の1件の一部である。 */
export type RowReasonItem = Parameters<typeof rowNoteOf>[0];

/** 一覧の行の、題の下に添えるもの。 */
export type RowReason = {
  /** 進まない理由。なければ undefined。元の Issue が変わったことは、行が別に足す(`openRowView`)。 */
  readonly text: string | undefined;
  /** これから来る開始日時の文。なければ undefined。 */
  readonly starts: string | undefined;
};

// 指摘の修正が始まらない理由のうち、枠を待つだけでないもの。状態の「修正」だけでは、なぜ始まらないかが分からない。
const HOLDING_WAITS: ReadonlySet<
  FactoryWait["reason"] | FindingFixWait | undefined
> = new Set([
  "fix_update_hold",
  "fix_update_pending",
  "fix_usage_threshold",
  "fix_usage_limit",
]);

// 枠が空けば続くタスクか。状態の「続き」と「再開」が、同じことを言う。
function continuesSoon(item: RowReasonItem): boolean {
  return (
    item.continuationWait == null &&
    (item.inputState === "queued" ||
      (item.status === "paused" && item.run?.resumeRequested === true))
  );
}

// 人が止めた一時停止の、止まった段階。付け足す行の文は、それまでに動いていた時間を含むので、段階だけを書き直す。
// 続けられない理由があれば、そちらを言うので undefined。
function stoppedStageOf(
  item: RowReasonItem,
  now: number,
  timeZone: string | undefined,
): string | undefined {
  const { status, run, kind } = item;
  return status === "paused" &&
    run?.pauseReason === "user" &&
    !run.resumeRequested &&
    stallReasonText(item, now, timeZone) === undefined
    ? phaseText(run.phase, run.fixCount, undefined, kind)
    : undefined;
}

// 文のうち、状態の列と、次にすることと、開始日時が言わないもの。
function textOf(
  item: RowReasonItem,
  note: RowNote,
  starts: string | undefined,
  now: number,
  timeZone: string | undefined,
): string | undefined {
  const { status } = item;
  if (note.kind === "progress" || continuesSoon(item)) return undefined;
  if (note.kind === "pull_request") {
    const told =
      item.postMergeProblem != null ||
      HOLDING_WAITS.has(item.factoryWait?.reason);
    return told ? note.after : undefined;
  }
  if (status === "reported") {
    return HOLDING_WAITS.has(item.findingFixWait ?? undefined)
      ? note.text
      : undefined;
  }
  return (
    stoppedStageOf(item, now, timeZone) ??
    (note.text === starts ? undefined : note.text)
  );
}

/**
 * 一覧の行の、題の下に添える理由を決める。
 *
 * 状態の列(`workStateOf`)と、次にすること(`nextActionOf`)が言うことは、書かない。経った時間と、PR の番号と、注意が必要な変更かも書かない。
 *
 * @param item 行の状態を決めるタスク。
 * @param now 今の時刻(エポックからのミリ秒)。
 * @param timeZone 時刻を書く時間帯(IANA の名前)。省くと、表示する場所の時間帯。
 */
export function rowReasonOf(
  item: RowReasonItem,
  now: number,
  timeZone?: string,
): RowReason {
  const starts = startAfterText(item, now, timeZone);
  if (item.status === "awaiting_children") {
    const { childrenProgress } = item;
    return {
      text:
        childrenProgress == null
          ? undefined
          : childrenHoldText(childrenProgress),
      starts,
    };
  }
  const note = rowNoteOf(
    { ...item, issueChanged: false },
    undefined,
    now,
    timeZone,
  );
  return {
    text:
      note === undefined
        ? undefined
        : textOf(item, note, starts, now, timeZone),
    starts,
  };
}
