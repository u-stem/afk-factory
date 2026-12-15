import type {
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { locksPlacement } from "@/client/features/work-items/lib/work-item-repository";
import {
  defaultPatternOf,
  documentChoiceOf,
  type FlowPattern,
  patternChoicesOf,
  patternForChoice,
} from "@/shared/flow-pattern";
import type { GateDocument } from "@/shared/gate-document-text";

/**
 * 種別の項目が、パターンを選べるかを答える。
 *
 * 選べるパターンが2つ以上の種別(機能、不具合、改善)だけが、選ぶ欄を持つ。初期設定と調査は、パターンが1つなので、欄を出さない。
 *
 * @param kind 作業項目の種別。
 */
export function showsPatternField(kind: WorkItemKind): boolean {
  return patternChoicesOf(kind).length > 1;
}

/**
 * 項目のパターンが、今の状態では変えられないかを答える。
 *
 * 実行が作業を始めた後(進行中、一時停止、入力待ち、確認待ち、完了、続きのある中止)は変えられない。
 * 分け方は、サーバーの `locksPattern`(src/server/domain/work-item.ts)と揃える。
 *
 * @param status 作業項目の状態。
 * @param canceledMidRun 進行中か一時停止から中止したか。詳細の API が返す値。
 */
export function locksPattern(
  status: WorkItemStatus,
  canceledMidRun: boolean,
): boolean {
  return (
    locksPlacement(status, canceledMidRun) ||
    status === "merge_checking" ||
    status === "done"
  );
}

/**
 * 選ぶ欄が選んで見せるパターン。選んでいなければ、種別の既定のパターンである。
 *
 * @param kind 作業項目の種別。
 * @param pattern 入力が持つ、選んだパターン。種別の既定を選んだとき(と選んでいないとき)は null。
 */
export function shownPatternOf(
  kind: WorkItemKind,
  pattern: FlowPattern | null,
): FlowPattern {
  return pattern ?? defaultPatternOf(kind);
}

/**
 * 選ぶ欄で選んだパターンを、入力が持つ値にする。種別の既定を選んだときは、選んでいないこと(null)にする。
 *
 * @param kind 作業項目の種別。
 * @param picked 選ぶ欄で選んだパターン。
 */
export function patternChoiceOf(
  kind: WorkItemKind,
  picked: FlowPattern,
): FlowPattern | null {
  return picked === defaultPatternOf(kind) ? null : picked;
}

/**
 * 種別によらず入力が持つ選びのうち、種別が選べるものだけを返す。
 *
 * 選べない種別(初期設定、調査)にした間は、選びを残したまま、選んでいないものとして扱う。選べる種別に戻せば、選びが戻る。
 *
 * @param kind 作業項目の種別。
 * @param pattern 入力が持つ、選んだパターン。
 */
export function patternOfKind(
  kind: WorkItemKind,
  pattern: FlowPattern | null,
): FlowPattern | null {
  return showsPatternField(kind) ? pattern : null;
}

/**
 * 「実装の前に」のチェックボックスを押したときに呼ぶ関数を作る。
 *
 * 見せているパターンが書く文書のうち、押した文書だけを入れ替えた選びに当たるパターンを、`onChange` に渡す。
 * 種別が選べるパターンに当たりがなければ、何も渡さない。選べるパターンと選びが結べることは、テストが確かめる。
 *
 * @param kind 作業項目の種別。
 * @param shown 今見せているパターン(`shownPatternOf`)。
 * @param document 押したチェックボックスの文書。
 * @param onChange 選んだパターンを受け取る関数。
 * @returns Radix のチェックボックスが、状態を変えたときに呼ぶ関数。
 */
export function documentToggleHandler(
  kind: WorkItemKind,
  shown: FlowPattern,
  document: GateDocument,
  onChange: (pattern: FlowPattern) => void,
): (checked: boolean | "indeterminate") => void {
  return (checked) => {
    const picked = patternForChoice(kind, {
      ...documentChoiceOf(shown),
      [document]: checked === true,
    });
    if (picked !== undefined) onChange(picked);
  };
}
