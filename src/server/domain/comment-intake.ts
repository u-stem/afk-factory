import {
  answersEntryQuestion,
  type ChangeRequest,
  type NewChangeRequestEntry,
} from "@/server/domain/change-request";

/**
 * GitHub のコメントだけで続けて始められる、修正の実行の数の上限の既定。設定で変えられる(`count-limits.ts`)。
 *
 * コメントは、エージェントが届きうるアカウントで書かれる。「人が毎回頼む」という前提が、この入口では成り立たない。
 * そのため、画面と CLI からの依頼を挟まずに続けて始めた修正の実行が、この数に達したら、受け取りを止める。
 * MCP の入口の修正依頼と衝突の解消の依頼も、受けない。
 */
export const AUTOMATED_REVISION_LIMIT = 3;

/**
 * タスクの GitHub のコメントの受け取りの状態。
 *
 * - `active`: 受け取っている
 * - `paused_limit`: 画面と CLI からの依頼を挟まずに、修正の実行が上限まで続いたので、止めている
 * - `paused_head`: PR の先頭が、ファクトリーが最後に push したコミットと違うか、ファクトリーに push の記録がないので、止めている
 * - `paused_overflow`: PR のコメントが多く、1回で読み切れないので、止めている
 */
export type CommentIntakeState =
  "active" | "paused_limit" | "paused_head" | "paused_overflow";

/**
 * 受け取りを止めている、GitHub の側の理由。見張りが GitHub を読んで決める。
 *
 * - `head`: 先頭が、ファクトリーが最後に push したコミットでない
 * - `overflow`: コメントが読み切れない
 */
export type CommentHold = "head" | "overflow";

/**
 * 画面と CLI からの依頼を挟まずに続いた、修正の実行の数を数える。
 *
 * 新しい依頼から順に見て、連なりを切る中身(`resetsAutomatedStreak`: 人が今頼んだ中身)を持つ依頼で止める。そこから先は、人が頼んだ回なので数えない。
 * レビューの指摘だけの依頼は、数えず、切りもしない(`countsTowardAutomatedStreak`)。ファクトリーが自分のレビューから並べた依頼で、GitHub のコメントの受け取りの歯止めとは別の上限を持つため。
 *
 * @param startedNewestFirst 同じ PR の、実行を始めた依頼の印。新しい順。`hasHumanEntry` は連なりを切る中身を持つか、`countsTowardStreak` は連なりに数える中身を持つか。
 */
export function automatedStreak(
  startedNewestFirst: readonly {
    readonly hasHumanEntry: boolean;
    readonly countsTowardStreak: boolean;
  }[],
): number {
  let streak = 0;
  for (const request of startedNewestFirst) {
    if (request.hasHumanEntry) break;
    if (request.countsTowardStreak) streak += 1;
  }
  return streak;
}

/**
 * 受け取りの状態を決める。
 *
 * 上限は、PR の先頭より先に見る。並んでいる依頼が、人の打った中身を持つときは、人が頼んだ回になるので、止めない。
 *
 * @param input `streak` は、続いた修正の実行の数(`automatedStreak`)。`limit` は、その上限(設定の `automatedRevisionLimit`)。
 *   `queuedHasHumanEntry` は、並んでいる依頼が、連なりを切る中身(`resetsAutomatedStreak`)を持つか。
 *   `hold` は、GitHub を読んで決めた、止めている理由。止めていなければ null。
 */
export function judgeCommentIntake(input: {
  readonly streak: number;
  readonly limit: number;
  readonly queuedHasHumanEntry: boolean;
  readonly hold: CommentHold | null;
}): CommentIntakeState {
  if (input.streak >= input.limit && !input.queuedHasHumanEntry) {
    return "paused_limit";
  }
  switch (input.hold) {
    case "head":
      return "paused_head";
    case "overflow":
      return "paused_overflow";
    case null:
      return "active";
  }
}

/**
 * 依頼の中身のうち、次の依頼へ持ち越すもの(`isCarriedOver`)を返す。答えを持つものも含める。
 *
 * 失敗したか、中止した修正の実行の依頼から、次の依頼へ持ち越すのに使う。
 * 持ち越すのは、GitHub のコメントと、レビューの指摘である。人が今頼んだ中身(`screen`、`conflict`)と、ファクトリーが並べた衝突の解消(`auto_conflict`)と落ちた CI の修正(`auto_ci`)は、含めない。衝突の解消の依頼は、失敗したら頼み直してもらう。CI の修正が失敗したら、CI の失敗の見張りが人の出番に出す。
 * レビューの指摘は、出どころ(`finding`)も写す。出どころは、指摘の見出し、場所、レビューした版を持ち、依頼を読めるようにするため。
 * 答えは、実行が失敗しても保存される。持ち越すときは、答えを写さず、新しい中身は答えを持たない。
 * 答えがある中身を外すと、実行が一部だけ答えて失敗したときに、答えた中身が、新しい依頼から消えるため。
 *
 * @param request 前の修正の実行を始めた依頼。
 * @returns 持ち越す中身。並びは、依頼の並びのまま。ID は、前の中身のまま。
 */
export function carriedEntriesOf(
  request: Pick<ChangeRequest, "entries">,
): NewChangeRequestEntry[] {
  return request.entries.flatMap((entry) => {
    if (!answersEntryQuestion("isCarriedOver", entry.kind)) return [];
    const carried: NewChangeRequestEntry = {
      id: entry.id,
      kind: entry.kind,
      body: entry.body,
      github: entry.github,
    };
    return [
      entry.finding === undefined
        ? carried
        : { ...carried, finding: entry.finding },
    ];
  });
}
