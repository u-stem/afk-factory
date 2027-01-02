import type { WorkItemKind, WorkItemStatus } from "@/shared/api-types";
import { BLOCKED_BY_LABEL } from "@/shared/blocked-by-label";
import { documentsOf, type FlowPattern } from "@/shared/flow-pattern";
import {
  GATE_DOCUMENT_TEXTS,
  type GateDocument,
} from "@/shared/gate-document-text";

/** 種別の表示名。サーバーの種別が増えたら、型の検査がここの漏れを知らせる。 */
export const KIND_LABELS = {
  feature: "機能",
  bug: "不具合",
  chore: "改善",
  setup: "初期設定",
  investigation: "調査",
  review: "レビュー",
} as const satisfies Record<WorkItemKind, string>;

/**
 * 「流れ」の欄の、チェックボックスの名前。文書ごとに、書かせるものを言う。
 * 並べる順は、文書の並び(`GATE_DOCUMENT_NAMES`)である。
 */
export const PRE_IMPLEMENTATION_LABELS = {
  requirements: "要件を決める",
  design: "設計を書く",
} as const satisfies Record<GateDocument, string>;

/**
 * パターンが実装の前に書く文書を、名前で言う。詳細の属性の値と、CLI の出力が使う。
 * 名前は「、」でつなぐ(「要件、設計」)。何も書かないパターンは「なし」である。
 *
 * @param pattern パターン。
 */
export function preImplementationText(pattern: FlowPattern): string {
  const documents = documentsOf(pattern);
  return documents.length === 0
    ? "なし"
    : documents
        .map((document) => GATE_DOCUMENT_TEXTS[document].label)
        .join("、");
}

/**
 * 状態の表示名。詳細の属性と、一覧の行の状態に使う。
 */
export const STATUS_LABELS = {
  todo: "着手待ち",
  on_hold: "保留",
  running: "進行中",
  paused: "一時停止",
  awaiting_input: "入力待ち",
  in_review: "確認待ち",
  reported: "確認待ち",
  merge_checking: "マージ後の CI 待ち",
  awaiting_children: "サブタスクの完了待ち",
  done: "完了",
  canceled: "中止",
  failed: "失敗",
} as const satisfies Record<WorkItemStatus, string>;

/**
 * 種別の値かを判定する。
 *
 * @param value 調べる文字列。保存した下書きなど、外から来た値。
 */
export function isWorkItemKind(value: string): value is WorkItemKind {
  return Object.hasOwn(KIND_LABELS, value);
}

/** 種別を、選ぶ欄に並べる順に並べたもの。 */
export const WORK_ITEM_KINDS: readonly WorkItemKind[] =
  Object.keys(KIND_LABELS).filter(isWorkItemKind);

/**
 * 画面、CLI、MCP から足せる種別。`WORK_ITEM_KINDS` から、レビューを除いたもの。
 * レビューのタスクは、ラベルを付けた PR から、ファクトリーだけが足す。
 * サーバーの `ADDABLE_KINDS`(src/server/domain/work-item.ts)と同じ並びである。層の向きで import できないので、同じ並びかを、テストで確かめる。
 */
export const ADDABLE_KINDS: readonly WorkItemKind[] = WORK_ITEM_KINDS.filter(
  (kind) => kind !== "review",
);

/**
 * 追加と編集のダイアログの、流れの欄の見出し。欄は、実装の前に書かせる文書の選びを含む、流れ全体を見せる。
 * 詳細の属性と CLI は、選びの結果(書かせる文書)だけを言うので、別の言葉(`FIELD_LABELS.pattern`)を使う。
 */
export const FLOW_FIELD_LABEL = "流れ";

/**
 * 追加と編集のダイアログの流れの欄で、実装の前に書かせる文書を、ファクトリーに選ばせるチェックボックスの名前。
 * 入っている間は保存がパターンを送らず、切ると、2つのチェックボックスの選びを送る(人が選んだことになる)。
 */
export const FACTORY_CHOICE_LABEL = "ファクトリーに任せる";

/** 「ファクトリーに任せる」が入っていて、ファクトリーがまだ選んでいない間、その下に添える1文。 */
export const FACTORY_CHOICE_PENDING_TEXT = "着手の前に選びます";

/**
 * 入力の欄の見出し。CLI の入力の誤りの文と、詳細の属性の見出しが使う。画面の追加と編集の欄も同じ言葉を使うが、パターンの欄だけは、流れ全体を見せるので、`FLOW_FIELD_LABEL` を使う。
 * 鍵は、API が誤りで返す欄の名前である。
 */
export const FIELD_LABELS = {
  title: "タイトル",
  kind: "種別",
  pattern: "実装の前に",
  // ファクトリーに選び直させる変更の誤りも、パターンと同じ見出しで出す。
  returnPatternToFactory: "実装の前に",
  patternChosenBy: "実装の前に",
  productId: "プロダクト",
  repository: "リポジトリ",
  causedBy: "原因のタスク",
  startAfter: "開始日時",
  recording: "録画を残す",
  docker: "Docker を使う",
  description: "説明",
  content: "修正依頼の内容",
  note: "補足",
} as const;

/** 追加と編集のダイアログで、「録画を残す」のチェックボックスに添える説明。 */
export const RECORDING_NOTE = "画面を変えたときだけ録ります";

/** 初期設定の追加のダイアログで、「Docker を使う」のチェックボックスに添える説明。 */
export const DOCKER_NOTE = "DB などを使うコマンドを、VM で実行します";

/** 「録画を残す」と「Docker を使う」が入であることの言葉。切のときは、行を出さない。 */
export const CHOSEN_TEXT = "有効";

/** Docker を使う初期設定の、属性の行(`ATTRIBUTE_LABELS.docker`)の値。使わないときは、行を出さない。 */
export const DOCKER_ATTRIBUTE_TEXT = "使う";

/** 詳細の属性の見出し。画面の詳細と、`afktory show` が、同じ言葉を使う。どちらか一方だけが出す行もある。 */
export const ATTRIBUTE_LABELS = {
  kind: FIELD_LABELS.kind,
  pattern: FIELD_LABELS.pattern,
  status: "状態",
  startAfter: FIELD_LABELS.startAfter,
  recording: FIELD_LABELS.recording,
  // 詳細の右の欄の見出しは、幅が狭い。値の「使う」と合わせて、欄の名前と同じ意味にする。
  docker: "Docker",
  pullRequest: "PR",
  postMerge: "マージ後",
  review: "レビュー",
  audit: "監査",
  originItem: "元のタスク",
  parent: "親",
  children: "サブタスク",
  blockedBy: BLOCKED_BY_LABEL,
  blocking: "ブロック先",
  cause: FIELD_LABELS.causedBy,
  defects: "見つかった不具合",
  product: FIELD_LABELS.productId,
  repository: FIELD_LABELS.repository,
  source: "追加元",
  issue: "Issue",
  createdAt: "登録日時",
  updatedAt: "更新日時",
  doneAt: "完了日時",
  canceledAt: "中止日時",
} as const;

/** プロダクトやリポジトリが決まっていないことの言葉。 */
export const UNDECIDED_TEXT = "未定";

/** 一覧にないプロダクトの呼び名。保存した条件や古い URL には、消したプロダクトが残る。一覧の絞り込みと、統計が使う。 */
export const DELETED_PRODUCT_TEXT = "削除したプロダクト";
