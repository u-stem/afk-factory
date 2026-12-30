import type { Run } from "@/cli/client";
import type { RenderEnv } from "@/cli/context";
import type { WorkItemKind, WorkItemSummary } from "@/shared/api-types";
import { formatMinutes } from "@/shared/duration";
import {
  type CancelReasonField,
  type ContinuationHold,
  pauseText as sharedPauseText,
  phaseText as sharedPhaseText,
  REVISION_MARK,
  type RowNote,
  rowNoteOf,
  stallReasonText,
} from "@/shared/run-labels";

/**
 * 実行の段階を書く。直しの段階では、何回目かを添える(`直し 1`)。
 *
 * ファクトリーの状態を読まないので、直しの上限(`直し 1/2` の分母)は書かない。
 *
 * @param run 実行の段階と、直しに入った回数。
 * @param kind タスクの種別。調査なら、実装の段階を「調査」と書く。
 */
export function phaseText(
  run: Pick<Run, "phase" | "fixCount">,
  kind: WorkItemKind,
): string {
  return sharedPhaseText(run.phase, run.fixCount, undefined, kind);
}

/**
 * 一時停止の理由の文を決める。文の決め方は、画面と同じ `shared/run-labels` にある。
 *
 * @param run 一時停止の理由、解除の時刻(ISO 8601)、「再開」を押したか。
 * @param env 今の時刻と時間帯。
 * @param wait 続きを止めているもの(`continuationHoldOf`)。枠を待つだけなら null か、省く。
 * @returns 理由の文。文を出さないときは undefined。
 */
export function pauseText(
  run: Parameters<typeof sharedPauseText>[0],
  env: Pick<RenderEnv, "now" | "timeZone">,
  wait?: ContinuationHold | null,
): string | undefined {
  return sharedPauseText(run, env.now.getTime(), env.timeZone, wait);
}

/**
 * タスクの状態に添える1行を決める。`afktory show` と、終わったタスクの一覧が使う。終わっていないタスクの一覧は `listNote` を使う。
 *
 * 進行中は段階と経った時間(修正の実行は、先頭に「修正」)、確認待ちは PR の番号(修正依頼に関わる状態か PR の衝突があれば、後ろにその文)、ほかは進まない理由や、止まった段階である。
 * 開始日時を待つタスクには、その日時を出す。ほかに着手できない理由があるか、保留なら、その日時も並べる。
 * 元の Issue が変わったタスクには、最後に、そのことを添える。
 * 内容は、画面と同じ `shared/run-labels` の `rowNoteOf` が決める。
 *
 * @param item 一覧の1件。
 * @param env 今の時刻と時間帯。
 * @returns 添える文。添えるものがなければ undefined。
 */
export function rowNote(
  item: Pick<
    WorkItemSummary,
    | "kind"
    | "status"
    | "run"
    | "startBlocker"
    | "changeRequestQueued"
    | "pullRequestConflicting"
    | "inputState"
  > &
    CancelReasonField & {
      /** 開始日時。待たないなら null。 */
      readonly startAfter: WorkItemSummary["startAfter"];
      /** 前のサブタスクを待つサブタスクを、今止めているタスクの番号。あれば、行は、どのタスクを待っているかを言う。 */
      readonly blockedBy?: WorkItemSummary["blockedBy"] | undefined;
      /** 続きを止めているファクトリー全体の理由。あれば、行は、枠のことではなく、その理由を言う。 */
      readonly continuationWait?: WorkItemSummary["continuationWait"];
      /** 確認待ちのレビューが、指摘の修正を待っているか。待っていれば、行は待っているものを言う。 */
      readonly findingFixWait?: WorkItemSummary["findingFixWait"];
      /** 確認待ちのレビューが待っている相手の元のタスク。分かれば、行の文に番号を入れる。 */
      readonly findingFixOrigin?: WorkItemSummary["findingFixOrigin"];
      /** PR の確認待ちのタスクが、ファクトリーが進めるのを待っているか。待っていれば、PR の番号の後ろに、待っているものを添える。 */
      readonly factoryWait?: WorkItemSummary["factoryWait"];
      /** PR の確認待ちのタスクの、今の PR は、注意が必要な変更を含むか。あれば、人の番の行の PR の番号の後ろに添える。 */
      readonly cautioned?: WorkItemSummary["cautioned"];
      /** PR の確認待ちのタスクの PR の CI が落ちていて、人が動く番か。真なら、PR の番号の後ろに、落ちていることを添える。 */
      readonly pullRequestCiFailed?: WorkItemSummary["pullRequestCiFailed"];
      /** 元の Issue に、確認済みにしていない変化があるか。あれば、行の最後に、変わったことを添える。 */
      readonly issueChanged?: WorkItemSummary["issueChanged"];
      /** マージのコミットの CI を待つタスクの、人に知らせる問題。あれば、PR の番号の後ろに、問題を添える。 */
      readonly postMergeProblem?: WorkItemSummary["postMergeProblem"];
    },
  env: Pick<RenderEnv, "now" | "timeZone">,
): string | undefined {
  const now = env.now.getTime();
  const note = rowNoteOf(item, undefined, now, env.timeZone);
  if (note === undefined) return undefined;
  return [noteText(note, now), note.trailing]
    .filter((part) => part !== undefined)
    .join(" · ");
}

/**
 * 終わっていないタスクの一覧の、行の下に添える1行を決める。
 *
 * 状態の列が言うこと(動いている段階、PR の衝突、CI の失敗など)は書かない。経った時間も書かない。一覧で次にすることを変えないためである。
 * 注意が必要な変更かも書かない。次にすることは変わらないためである。どちらも `afktory show` で読める。
 * 元の Issue が変わったことは、行が別に足す(`WorkRow` の `issueChanged`)。
 *
 * @param item 一覧の1件。
 * @param env 今の時刻と時間帯。
 * @returns 添える文。添えるものがなければ undefined。
 */
export function listNote(
  item: Omit<Parameters<typeof rowNote>[0], "cautioned" | "issueChanged">,
  env: Pick<RenderEnv, "now" | "timeZone">,
): string | undefined {
  const now = env.now.getTime();
  const note = rowNoteOf(
    { ...item, cautioned: false, issueChanged: false },
    undefined,
    now,
    env.timeZone,
  );
  return note === undefined ? undefined : listNoteText(note, item, env);
}

function listNoteText(
  note: RowNote,
  item: Parameters<typeof listNote>[0],
  env: Pick<RenderEnv, "now" | "timeZone">,
): string | undefined {
  const { status, run, kind, factoryWait } = item;
  const now = env.now.getTime();
  if (note.kind === "progress") return undefined;
  // PR の番号の後ろの文は、状態の列と同じことを言う。待っているレビューの番号だけは、状態の列にない。
  if (status === "in_review" && factoryWait?.reviewNumber == null) {
    return note.text;
  }
  // 人が止めた一時停止の文は、それまでに動いていた時間を含むので、段階だけを書き直す。続けられない理由があれば、そちらを言う。
  const stoppedByPerson =
    status === "paused" &&
    run?.pauseReason === "user" &&
    !run.resumeRequested &&
    stallReasonText(item, now, env.timeZone) === undefined;
  return stoppedByPerson ? phaseText(run, kind) : noteText(note, now);
}

// 付け足すものの文。ほかの文の後ろに続ける文(`trailing`)は含めない。
function noteText(note: RowNote, now: number): string {
  switch (note.kind) {
    case "progress":
      return `${note.revision ? `${REVISION_MARK} · ` : ""}${note.phase} · ${formatMinutes(now - note.activeSinceMs)}`;
    case "pull_request":
      return [note.text, note.caution, note.after]
        .filter((part) => part !== undefined)
        .join(" · ");
    case "text":
      return note.starts === undefined
        ? note.text
        : `${note.text} · ${note.starts}`;
  }
}
