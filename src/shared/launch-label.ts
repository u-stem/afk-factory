import type { RunPhase, WorkItemKind, WorkLogEntry } from "@/shared/api-types";
import {
  PHASE_LABELS,
  phaseText,
  REPLY_KIND_LABELS,
} from "@/shared/run-labels";

/** 起動の名前。名前を知らない起動(印を書く前の出力)は null。 */
type LaunchLabel = Extract<WorkLogEntry, { readonly kind: "launch" }>["label"];

// 実行の段階でない名前の、表示名。サーバーが名前を足すと、ここで足し忘れが型検査で落ちる。
const NAMED_LAUNCH_LABELS = {
  replying: REPLY_KIND_LABELS.answer,
  pre_reviewing: "PR 前のレビュー",
  claim_checking: "本文の確認",
  refuting_design: "設計の反証",
  fixing_findings: "指摘の直し",
  drawing_mockup: "画面のモックアップ",
  drawing_overview: "設計の要点",
} as const satisfies Record<
  Exclude<NonNullable<LaunchLabel>, RunPhase>,
  string
>;

function isPhase(label: NonNullable<LaunchLabel>): label is RunPhase {
  return Object.hasOwn(PHASE_LABELS, label);
}

/**
 * 起動の名前を、人に見せる工程名にする。起動した時点の実行の段階を、状況のタブと同じ言葉で書く。
 *
 * 調査とレビューのタスクは、状況のタブと同じく、実装の段階を「調査」「レビュー」と書く(`phaseText`)。
 * 直しは、何回目かを書かない(直しの回数は、起動の印に持たない)。
 * 依頼の中身への答えを書く起動は、段階ではなく「回答」と書く。答えの種類の「回答」(`REPLY_KIND_LABELS`)と同じ言葉である。
 * PR を作る前に、新しいセッションでレビューさせる起動は、「PR 前のレビュー」と書く。主のセッションの起動と見分けるため。
 * PR の本文の主張を、新しいセッションで記録と照らさせる起動は、「本文の確認」と書く。同じ理由である。
 * 設計を、新しいセッションで反証させる起動は、「設計の反証」と書く。段階は設計のままで、設計を書かせる起動と見分けるためである。
 * 設計に添える画面のモックアップを書かせる起動は、「画面のモックアップ」と書く。段階は設計のままで、設計を書かせる起動と見分けるためである。
 * 設計を、承認する人が読む要点にまとめさせる起動は、「設計の要点」と書く。段階は設計のままで、設計を書かせる起動と見分けるためである。
 * PR 前のレビューの指摘を、主のセッションの続きで直させる起動は、「指摘の直し」と書く。段階は PR のままで、PR の文を書かせる起動と見分けるためである。
 * 段階の名前では、何のための起動かが伝わらず、同じ名前の区切りが並んでしまうため。
 *
 * @param label 起動の名前。印を書く前の出力は null。
 * @param kind タスクの種別。
 * @returns 名前がなければ「起動」。
 */
export function launchLabelOf(label: LaunchLabel, kind: WorkItemKind): string {
  if (label === null) return "起動";
  if (!isPhase(label)) return NAMED_LAUNCH_LABELS[label];
  return phaseText(label, 0, undefined, kind);
}
