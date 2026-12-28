import type {
  WorkItemKind,
  WorkItemStatus,
} from "@/client/features/work-items/api/work-items-api";
import { locksPlacement } from "@/client/features/work-items/lib/work-item-repository";
import type { WorkItemSource } from "@/shared/api-types";
import {
  defaultPatternOf,
  documentChoiceOf,
  type FlowPattern,
  patternChoicesOf,
  patternForChoice,
} from "@/shared/flow-pattern";
import type { GateDocument } from "@/shared/gate-document-text";

/**
 * 種別のタスクが、パターンを選べるかを答える。
 *
 * 選べるパターンが2つ以上の種別(機能、不具合、改善)だけが、選ぶ欄を持つ。初期設定と調査は、パターンが1つなので、欄を出さない。
 *
 * @param kind タスクの種別。
 */
export function showsPatternField(kind: WorkItemKind): boolean {
  return patternChoicesOf(kind).length > 1;
}

/**
 * タスクのパターンが、今の状態では変えられないかを答える。
 *
 * 実行が作業を始めた後(進行中、一時停止、入力待ち、確認待ち、マージ後の CI 待ち、サブタスクの完了待ち、完了、続きのある中止)は変えられない。
 * 分け方は、サーバーの `locksPattern`(src/server/domain/work-item.ts)と揃える。
 *
 * @param status タスクの状態。
 * @param canceledMidRun 進行中か一時停止から中止したか。詳細の API が返す値。
 */
export function locksPattern(
  status: WorkItemStatus,
  canceledMidRun: boolean,
): boolean {
  return (
    locksPlacement(status, canceledMidRun) ||
    status === "merge_checking" ||
    status === "awaiting_children" ||
    status === "done"
  );
}

/**
 * ファクトリーがパターンを選ぶ入口。
 *
 * サーバーの `ROUTED_SOURCES`(src/server/domain/work-item.ts)と同じ値である。層の向きで import できないので、同じ値かを、テストで確かめる。
 */
export const ROUTED_SOURCES: readonly WorkItemSource[] = [
  "ui",
  "mcp",
  "cli",
  "github_issue",
  "scheduled_check",
];

/**
 * タスクが、ファクトリーにパターンを選ばせられるタスクかを答える。
 *
 * 入口が、パターンを選ぶ入口(`ROUTED_SOURCES`)で、種別が選べるパターンを持ち(実装の流れ)、設計から分けたサブタスクではない。
 * 分け方は、サーバーの `routesPattern`(src/server/domain/work-item.ts)と揃える。
 *
 * @param item タスクの入口と種別と、設計から分けたサブタスクか。
 */
export function routesPattern(item: {
  readonly source: WorkItemSource;
  readonly splitChild: boolean;
  readonly kind: WorkItemKind;
}): boolean {
  return (
    ROUTED_SOURCES.includes(item.source) &&
    !item.splitChild &&
    showsPatternField(item.kind)
  );
}

/**
 * 編集のダイアログが、「ファクトリーに任せる」を出すかを答える。
 *
 * ファクトリーにパターンを選ばせられて(`routesPattern`)、パターンを変えられる(`locksPattern` でない)タスクだけに出す。
 *
 * @param item タスクの入口、設計から分けたサブタスクか、種別、状態と、進行中か一時停止から中止したか。
 */
export function showsFactoryChoice(item: {
  readonly source: WorkItemSource;
  readonly splitChild: boolean;
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
  readonly canceledMidRun: boolean;
}): boolean {
  return routesPattern(item) && !locksPattern(item.status, item.canceledMidRun);
}

/**
 * 保存したタスクの、「ファクトリーに任せる」の状態を答える。
 *
 * 欄を出すタスク(`showsFactoryChoice`)のうち、ファクトリーが選んだタスクと、ファクトリーの判断を待っているタスクが、入っている。
 * 判断を試みて何も選べなかったタスクは、入れない。そのタスクは、判断し直されず、既定のパターンで着手するため。
 * 選び手を記録する前に人が選んだパターン(選び手が null で、パターンがある)も、入れない。入れると、判断し直す相手がいないまま、人の選びが任せたことに見えるため。
 * 欄を出さないタスクは、いつも false である。
 *
 * @param item タスクの入口、設計から分けたサブタスクか、種別、状態、進行中か一時停止から中止したかと、パターンを選んだものと、判断を待っているか(詳細の API が返す値)。
 */
export function factoryChoosesPattern(item: {
  readonly source: WorkItemSource;
  readonly splitChild: boolean;
  readonly kind: WorkItemKind;
  readonly status: WorkItemStatus;
  readonly canceledMidRun: boolean;
  readonly patternChosenBy: "human" | "factory" | null;
  readonly patternJudgementPending: boolean;
}): boolean {
  return (
    showsFactoryChoice(item) &&
    (item.patternChosenBy === "factory" || item.patternJudgementPending)
  );
}

/**
 * 「ファクトリーに任せる」の横に、「まだ選んでいない」ことの添え書きを出すかを答える。
 *
 * 入っている間で、見せるファクトリーの選びがない(保存したタスクの選び手が `factory` でない)ときに出す。
 * 誰も選んでいないタスクと、人が選んだタスクに、今入れたときである。後者は、入れると2つの文書のチェックボックスが空になり、保存すると、着手の前にファクトリーが選ぶ。
 * ファクトリーが選んだ後は、2つの文書のチェックボックスが、その選びを見せる。切れている間は、人が選ぶ。
 * 2つのチェックボックスが、どちらも空のままでも、「実装だけ」と読まれないようにするため。
 *
 * @param checked 「ファクトリーに任せる」が入っているか。
 * @param chosenBy 保存したタスクの、パターンを選んだもの。まだ保存していないタスク(追加のダイアログ)は null。
 */
export function factoryChoicePending(
  checked: boolean,
  chosenBy: "human" | "factory" | null,
): boolean {
  return checked && chosenBy !== "factory";
}

/**
 * 「ファクトリーに任せる」のチェックボックスを入れ替えたときに呼ぶ関数を作る。
 *
 * @param onChange 入っているかを受け取る関数。
 * @returns Radix のチェックボックスが、状態を変えたときに呼ぶ関数。途中の状態(`indeterminate`)は、入っていないものとして渡す。
 */
export function factoryChoiceToggleHandler(
  onChange: (checked: boolean) => void,
): (checked: boolean | "indeterminate") => void {
  return (checked) => onChange(checked === true);
}

/**
 * 詳細の「実装の前に」の行の下に出す、ファクトリーが選んだことと理由の1行を決める。
 *
 * 出すのは、ファクトリーが、既定と違うパターンを選んだタスクだけである。理由は、エージェントが書いた文なので、文字として出す。
 * 理由がない(空白だけの文も含む)ときは、「ファクトリーが選びました」だけにする。理由がない原因は、選んだ道すじで違い、1つの原因を言えないため。
 *
 * @param item タスクの種別、パターンと、それを選んだもの、理由。
 * @returns 1行の文。出さないときは undefined。
 */
export function factoryChoiceNote(item: {
  readonly kind: WorkItemKind;
  readonly pattern: FlowPattern | null;
  readonly patternChosenBy: "human" | "factory" | null;
  readonly patternReason: string | null;
}): string | undefined {
  if (
    item.patternChosenBy !== "factory" ||
    item.pattern === null ||
    item.pattern === defaultPatternOf(item.kind)
  ) {
    return undefined;
  }
  const reason = item.patternReason?.trim() ?? "";
  return reason === ""
    ? "ファクトリーが選びました"
    : `ファクトリーが選びました: ${reason}`;
}

/**
 * 選ぶ欄が選んで見せるパターン。選んでいなければ、種別の既定のパターンである。
 *
 * @param kind タスクの種別。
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
 * @param kind タスクの種別。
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
 * @param kind タスクの種別。
 * @param pattern 入力が持つ、選んだパターン。
 */
export function patternOfKind(
  kind: WorkItemKind,
  pattern: FlowPattern | null,
): FlowPattern | null {
  return showsPatternField(kind) ? pattern : null;
}

/**
 * 「流れ」のチェックボックスを押したときに呼ぶ関数を作る。
 *
 * 見せているパターンが書く文書のうち、押した文書だけを入れ替えた選びに当たるパターンを、`onChange` に渡す。
 * 種別が選べるパターンに当たりがなければ、何も渡さない。選べるパターンと選びが結べることは、テストが確かめる。
 *
 * @param kind タスクの種別。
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
