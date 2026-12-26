import type {
  WorkItemKind,
  WorkItemStatus,
  WorkItemSummary,
} from "@/client/features/work-items/api/work-items-api";
import { isEditKind } from "@/client/features/work-items/lib/pickable-kinds";
import { STATUS_LABELS } from "@/shared/work-item-labels";
import { workItemDigits, workItemRef } from "@/shared/work-item-ref";

/**
 * 入力欄が持つ、選んだ原因の項目。
 *
 * 選んだ項目を、一覧を読み直さずに引き金へ出せるよう、番号とタイトルも持つ。下書きにも、この形で残す。
 */
export type CauseChoice = {
  readonly id: string;
  readonly number: number;
  readonly title: string;
};

/** 原因の項目の候補。選んだ項目と同じ欄に、状態を足したもの。 */
export type CauseCandidate = CauseChoice & {
  readonly status: WorkItemStatus;
};

/**
 * 終わった項目から読む件数の上限。
 *
 * 原因の項目は、マージした後に不具合が見つかった項目なので、終わった新しい項目から選ぶことが多い。
 * 数百件でも一覧が使えるよう、新しい項目に絞る。API が受ける上限(1000)より小さくする。
 */
export const CAUSE_FINISHED_LIMIT = 300;

/**
 * 原因の項目の欄を出す種別か。
 *
 * 原因の項目を持てるのは、不具合だけである。サーバーの `causeErrors`(src/server/domain/work-item.ts)と揃える。
 *
 * @param kind 入力の種別。
 */
export function showsCauseField(kind: WorkItemKind): boolean {
  return kind === "bug";
}

/**
 * 保存に送る、原因の項目の ID を返す。
 *
 * 不具合以外の入力は、選んでいても送らない(null を送って、結びを外す)。欄を隠している間に、前に選んだ項目が残らないようにするため。
 *
 * @param kind 入力の種別。
 * @param cause 選んでいる原因の項目。
 * @returns 送る ID。結ばないなら null。
 */
export function causeIdToSend(
  kind: WorkItemKind,
  cause: CauseChoice | null,
): string | null {
  return showsCauseField(kind) ? (cause?.id ?? null) : null;
}

/**
 * 2つの選びが同じ項目か。番号とタイトルが読み直しで変わっても、同じ項目として比べるため、ID で比べる。
 *
 * @param a 一方の選び。null は、選んでいないこと。
 * @param b もう一方の選び。
 */
export function sameCause(a: CauseChoice | null, b: CauseChoice | null) {
  return (a?.id ?? null) === (b?.id ?? null);
}

/**
 * 詳細の API が返した原因の項目を、入力欄の選びにする。
 *
 * @param cause 詳細の `cause`。結んでいなければ null。
 * @returns 選び。状態は持たない。
 */
export function toCauseChoice(
  cause: Pick<CauseChoice, "id" | "number" | "title"> | null,
): CauseChoice | null {
  return cause === null
    ? null
    : { id: cause.id, number: cause.number, title: cause.title };
}

// 候補の並びの順位。マージした項目を先に、中止した項目を後ろに置く。
function rank(status: WorkItemStatus): number {
  if (status === "done") return 0;
  return status === "canceled" ? 2 : 1;
}

/**
 * 原因の項目の候補を、選びやすい順に並べる。
 *
 * 候補は、実装の流れの項目(機能、不具合、改善)で、編集している項目自身を除く。
 * 完了した項目を、終わった新しい順に先頭へ置く。次に終わっていない項目を、番号の大きい順に置き、中止した項目は最後にする。
 * 終わった項目は、読んだ順(終わった新しい順)を保つ。
 *
 * @param unfinished 終わっていない項目。
 * @param finished 終わった(完了か中止の)項目。終わった新しい順。
 * @param selfId 編集している項目の ID。追加のときは undefined。
 * @returns 並べた候補。
 */
export function causeCandidates(
  unfinished: readonly WorkItemSummary[],
  finished: readonly WorkItemSummary[],
  selfId: string | undefined,
): CauseCandidate[] {
  const pick = (items: readonly WorkItemSummary[]): CauseCandidate[] =>
    items
      .filter((item) => isEditKind(item.kind) && item.id !== selfId)
      .map((item) => ({
        id: item.id,
        number: item.number,
        title: item.title,
        status: item.status,
      }));
  const ordered = [
    ...pick(finished),
    ...pick(unfinished).sort((a, b) => b.number - a.number),
  ];
  // 並べ替えは安定なので、同じ順位の中は、上で決めた順のまま残る。
  return ordered.sort((a, b) => rank(a.status) - rank(b.status));
}

/**
 * 一覧に出す行。候補か、候補の一覧にない、選んでいる項目である。
 *
 * 一覧にない項目は、状態を知らないので、状態を持たない。
 */
export type CauseRow = CauseChoice & {
  readonly status?: WorkItemStatus;
};

/**
 * 候補の一覧に、選んでいる項目の行を足す。
 *
 * 選んでいる項目が、一覧にないことがある。終わった項目は新しい `CAUSE_FINISHED_LIMIT` 件までしか読まないので、それより古い項目が原因のときである。
 * 一覧にないまま開くと、選んでいる項目が行にならず、開いてすぐ Enter を押すと、別の項目に替わってしまう。
 * そのため、一覧にない選んでいる項目を、先頭に足す。
 *
 * @param candidates 並べた候補。
 * @param chosen 選んでいる項目。選んでいなければ null。
 * @returns 一覧に出す行。選んでいる項目が一覧にあるときと、選んでいないときは、候補そのもの。
 */
export function withChosenCause(
  candidates: readonly CauseCandidate[],
  chosen: CauseChoice | null,
): readonly CauseRow[] {
  if (chosen === null) return candidates;
  if (candidates.some((candidate) => candidate.id === chosen.id)) {
    return candidates;
  }
  return [
    { id: chosen.id, number: chosen.number, title: chosen.title },
    ...candidates,
  ];
}

/**
 * 行に付ける、検索の対象の文字。番号とタイトルと状態を並べる。状態を知らない行は、状態を並べない。
 *
 * @param row 一覧の行。
 */
export function causeSearchText(row: CauseRow): string {
  const head = `${workItemRef(row.number)} ${row.title}`;
  return row.status === undefined
    ? head
    : `${head} ${STATUS_LABELS[row.status]}`;
}

/**
 * 一覧を開いたときに、選んだ行にする行の値を決める。
 *
 * 選んでいる項目があれば、その行にする。選んでいなければ「なし」の行にする。
 * 開いてすぐ Enter を押しても、値が変わらないようにするため。
 * 結んだ原因の項目が削除されていると、入力は空で、「なし」の行になる。Enter は、空のままにするだけで、サーバーの結びは変えない。
 *
 * @param rows 一覧の行。選んでいる項目の行を含む(`withChosenCause`)。
 * @param chosen 選んでいる項目。選んでいなければ null。
 * @param none 「なし」の行の値。
 * @returns cmdk の選んだ行の値。
 */
export function initialCauseRow(
  rows: readonly CauseRow[],
  chosen: CauseChoice | null,
  none: string,
): string {
  const row = rows.find((candidate) => candidate.id === chosen?.id);
  return row === undefined ? none : causeSearchText(row);
}

/**
 * 打った文字が、候補の検索の対象に含まれるかを答える。大文字と小文字は区別しない。
 *
 * 前後の空白は除く。空白で区切った語は、すべて含まれるときだけ当たる。番号は、`12`、`#12`、`AFK-12` のどれでも当たる。`#` だけを打った間は、絞らない。
 *
 * @param text 候補の検索の対象(`causeSearchText`)。
 * @param search 打った文字。
 * @returns 当たれば 1、当たらなければ 0。cmdk の `filter` が受ける形である。
 */
export function matchesCauseSearch(text: string, search: string): 0 | 1 {
  const haystack = text.toLowerCase();
  const words = search
    .toLowerCase()
    .split(/\s+/)
    .map((word) => workItemDigits(word) ?? word.replace(/^#/, ""))
    .filter((word) => word !== "");
  return words.every((word) => haystack.includes(word)) ? 1 : 0;
}
