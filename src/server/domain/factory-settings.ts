import {
  type AgentEffort,
  type AgentModelAlias,
  isAgentEffort,
  isAgentModelAlias,
} from "@/server/domain/agent-model";
import {
  checkIssueLabelPrefix,
  DEFAULT_ISSUE_LABEL_PREFIX,
} from "@/server/domain/issue-label";
import type { FieldError, Result } from "@/server/domain/validation";

/** `ReviewDraft` の値の一覧。画面の選択肢の並びでもある。厳しい方から並べる。 */
export const REVIEW_DRAFTS = ["all", "others", "none"] as const;

/**
 * レビューを、送らない下書きで書くか、すぐ送るか。
 *
 * - `all`: すべてのレビューを下書きで書く。自分の PR も含む。全部の文を、GitHub で読んでから送りたい人向け
 * - `others`: ほかの人が書いた PR と、フォークから出されたすべての PR は、下書きで書く。自分が書いた同じリポジトリの PR は、すぐ送る
 * - `none`: すべてすぐ送る。ほかの人の PR にも、読まれる前に、レビューが載る
 */
export type ReviewDraft = (typeof REVIEW_DRAFTS)[number];

/** ファクトリー全体の設定。画面から変えられる。 */
export type FactorySettings = {
  /** true なら、進行中の実行がなく、確認待ちと入力待ちの項目が合わせて上限(`reviewBacklogLimit`)に達していないときに、次の項目を自動で始める。 */
  readonly autoRun: boolean;
  /** true なら、実行の間と、実行を待っている間に、Mac のスリープを防ぐ。false なら、いつも防がない。席を離れている間も止まらないことがファクトリーの目的なので、既定は true。 */
  readonly keepAwake: boolean;
  /**
   * true なら、ファクトリーが、登録したリポジトリの Issue を読み、ラベルを付けた Issue を、作業項目として足す。
   * 入れると、人が足さなくても作業が始まりうる。そのため、利用者の側の MCP の入口からは入れられない。既定は false。
   */
  readonly issueIntake: boolean;
  /**
   * true なら、ファクトリーが、登録したリポジトリの PR を読み、ラベルを付けた PR を、レビューの作業項目として足す。
   * 入れると、人が足さなくても作業が始まりうる。そのため、利用者の側の MCP の入口からは入れられない。既定は false。
   */
  readonly pullRequestReview: boolean;
  /**
   * true なら、ファクトリーが、PR のレビューの結果を、GitHub に1つのレビューとして書く。
   * 利用者のログインで GitHub に書くので、入れると、人が頼まなくても、PR に文が載りうる。そのため、利用者の側の MCP の入口からは入れられない。
   * 「PR のレビュー」(`pullRequestReview`)が切れている間は、入っていても、書かない。既定は false。
   */
  readonly pullRequestReviewPosting: boolean;
  /** レビューを、下書き(未送信のレビュー)で書くか、すぐ送るか(`ReviewDraft`)。下書きは、利用者が GitHub で読んで、送る。既定は `others`。 */
  readonly reviewDraft: ReviewDraft;
  /**
   * true なら、ファクトリーが作った PR のレビューの指摘を、元の項目の修正として自動で渡す。
   * 「PR のレビュー」(`pullRequestReview`)が切れている間は、入っていても、渡さない。既定は true。
   * 入れても、GitHub には何も書かず、ほかの人の PR の指摘も渡さない。切る操作も、利用者の側の MCP の入口には出さない。
   */
  readonly reviewFindingFix: boolean;
  /**
   * true なら、PR を作る実装の実行が、PR を作る前に、自分の変更を新しいセッションでレビューし、結果を記録する。
   * 記録するだけで、PR にも実行の結果にも影響しない。「PR のレビュー」(`pullRequestReview`)とは独立で、切れていても働く。
   * 費用がかかるので、既定は false。切る操作と入れる操作は、利用者の側の MCP の入口には出さない。
   */
  readonly prePrReview: boolean;
  /**
   * true なら、ファクトリーが、マージされた自分の PR を1日に1件選び、見直す調査の項目として足す(`merged-audit.ts`)。
   * 足した項目は、ふつうの調査と同じにエージェントを起こすので、費用がかかる。そのため、既定は false で、入れる操作と切る操作は、利用者の側の MCP の入口には出さない。
   * 切れている間は、何も読まず、何も足さない。
   */
  readonly mergedAudit: boolean;
  /** 1回の実行に使える時間の上限(分)。 */
  readonly timeLimitMinutes: number;
  /** 1回の実行に使える金額の上限(米ドル)。 */
  readonly budgetUsd: number;
  /** 5時間の枠の使用率(%)がこの値に達したら、新しい実行を始めない。 */
  readonly usageThresholdPercent: number;
  /** 週の枠(5時間の枠以外の枠)の使用率(%)がこの値に達したら、新しい実行を始めない。 */
  readonly weeklyUsageThresholdPercent: number;
  /** PR の確認待ちの項目と、人の答えを待っている入力待ちの項目が、合わせてこの数に達したら、新しい実行を始めない。人の確認が追いつかなくなるのを防ぐため。 */
  readonly reviewBacklogLimit: number;
  /** Issue のラベル(`<接頭辞>-agent`)の接頭辞。プロダクトが自分の接頭辞を決めていなければ、この値を使う。決まりは `issue-label.ts` にある。 */
  readonly issueLabelPrefix: string;
  /**
   * すべての起動に渡すモデルの別名。null なら渡さず、claude の既定のモデルで動く。
   * 起動の種類(`LaunchKind`)ごとの上書きは、下の `read…`、`answer…`、`readiness…` である。
   */
  readonly agentModel: AgentModelAlias | null;
  /** すべての起動に渡す effort。null なら渡さない。 */
  readonly agentEffort: AgentEffort | null;
  /** 読みと判定の起動に渡すモデル。null なら `agentModel` と同じ。`agentModel` が null のときは、選べない。 */
  readonly readModel: AgentModelAlias | null;
  /** 読みと判定の起動に渡す effort。null なら `agentEffort` と同じ。`agentEffort` が null のときは、選べない。 */
  readonly readEffort: AgentEffort | null;
  /** 文を書く起動に渡すモデル。null なら `agentModel` と同じ。`agentModel` が null のときは、選べない。 */
  readonly answerModel: AgentModelAlias | null;
  /** 文を書く起動に渡す effort。null なら `agentEffort` と同じ。`agentEffort` が null のときは、選べない。 */
  readonly answerEffort: AgentEffort | null;
  /** 登録の前の確かめの起動に渡すモデル。null なら `agentModel` と同じ。`agentModel` が null のときは、選べない。 */
  readonly readinessModel: AgentModelAlias | null;
  /** 登録の前の確かめの起動に渡す effort。null なら `agentEffort` と同じ。`agentEffort` が null のときは、選べない。 */
  readonly readinessEffort: AgentEffort | null;
};

/** 設定をまだ保存していないときの値。 */
export const DEFAULT_FACTORY_SETTINGS: FactorySettings = {
  autoRun: false,
  keepAwake: true,
  issueIntake: false,
  pullRequestReview: false,
  pullRequestReviewPosting: false,
  reviewDraft: "others",
  reviewFindingFix: true,
  prePrReview: false,
  mergedAudit: false,
  timeLimitMinutes: 60,
  budgetUsd: 10,
  usageThresholdPercent: 80,
  weeklyUsageThresholdPercent: 90,
  reviewBacklogLimit: 3,
  issueLabelPrefix: DEFAULT_ISSUE_LABEL_PREFIX,
  agentModel: null,
  agentEffort: null,
  readModel: null,
  readEffort: null,
  answerModel: null,
  answerEffort: null,
  readinessModel: null,
  readinessEffort: null,
};

// 上限などの決まりは、ここの表だけに書く。画面と presentation には書かない。
const NUMBER_RULES = [
  { field: "timeLimitMinutes", min: 5, max: 480, integer: true },
  { field: "budgetUsd", min: 0.5, max: 100, integer: false },
  { field: "usageThresholdPercent", min: 10, max: 100, integer: true },
  { field: "weeklyUsageThresholdPercent", min: 10, max: 100, integer: true },
  { field: "reviewBacklogLimit", min: 1, max: 20, integer: true },
] as const satisfies readonly {
  readonly field: NumberSettingKey;
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
}[];

// 真偽の項目。
const BOOLEAN_FIELDS = [
  "autoRun",
  "keepAwake",
  "issueIntake",
  "pullRequestReview",
  "pullRequestReviewPosting",
  "reviewFindingFix",
  "prePrReview",
  "mergedAudit",
] as const satisfies readonly (keyof FactorySettings)[];

// ラベルの接頭辞の項目。
const TEXT_FIELDS = [
  "issueLabelPrefix",
] as const satisfies readonly (keyof FactorySettings)[];

// 選択肢の項目。ここにも真偽の項目にも文字の項目にもない項目が、数の項目になる。
const CHOICE_FIELDS = [
  "reviewDraft",
] as const satisfies readonly (keyof FactorySettings)[];

// モデルの項目。null(渡さない)か、別名の一覧(`AGENT_MODEL_ALIASES`)の値である。
const MODEL_FIELDS = [
  "agentModel",
  "readModel",
  "answerModel",
  "readinessModel",
] as const satisfies readonly (keyof FactorySettings)[];

// effort の項目。null(渡さない)か、`AGENT_EFFORTS` の値である。
const EFFORT_FIELDS = [
  "agentEffort",
  "readEffort",
  "answerEffort",
  "readinessEffort",
] as const satisfies readonly (keyof FactorySettings)[];

// 種類ごとの上書きは、全体の選び方が決まっているときだけ決められる。
// 理由: 続けた起動(`--resume`)は、モデルを渡さないと、前の起動のモデルのまま動く。
// どれか1つの起動がモデルを選んだら、すべての起動が選ばないと、起動の順で、動くモデルが変わってしまう。effort も同じ決まりにする。
const OVERRIDES = [
  {
    base: "agentModel",
    overrides: ["readModel", "answerModel", "readinessModel"],
  },
  {
    base: "agentEffort",
    overrides: ["readEffort", "answerEffort", "readinessEffort"],
  },
] as const satisfies readonly {
  readonly base: keyof FactorySettings;
  readonly overrides: readonly (keyof FactorySettings)[];
}[];

type NumberSettingKey = Exclude<
  keyof FactorySettings,
  | (typeof BOOLEAN_FIELDS)[number]
  | (typeof TEXT_FIELDS)[number]
  | (typeof CHOICE_FIELDS)[number]
  | (typeof MODEL_FIELDS)[number]
  | (typeof EFFORT_FIELDS)[number]
>;

/**
 * 値が `ReviewDraft` かを答える。DB の列は検査しないので、読み戻すときに使う。
 *
 * @param value 確かめる値。
 */
export function isReviewDraft(value: unknown): value is ReviewDraft {
  return REVIEW_DRAFTS.some((draft) => draft === value);
}

type NumberRule = (typeof NUMBER_RULES)[number];

/** 数の項目を確かめる。数でなければ invalid_value、範囲か整数の決まりに合わなければ out_of_range を返す。 */
function checkNumber(
  rule: NumberRule,
  value: unknown,
): { readonly value: number } | { readonly error: FieldError } {
  const { field, min, max, integer } = rule;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { error: { field, code: "invalid_value" } };
  }
  if ((integer && !Number.isInteger(value)) || value < min || value > max) {
    return { error: { field, code: "out_of_range", min, max, integer } };
  }
  return { value };
}

/**
 * 設定への変更が、決まりに合うかを確かめる。
 *
 * 送られた項目だけを、1つずつ確かめる。省いた項目と undefined の項目は、今の値のまま残るので見ない。
 * 項目をまたぐ決まりは、変えた後の設定(今の設定に変更を重ねたもの)で確かめる。
 * 種類ごとのモデルと effort の上書きは、全体の選び方が空のままでは、決められない(`OVERRIDES`)。
 * 上書きが残っているのに全体の選び方を空にする変更は、全体の選び方の項目の誤りにする。
 * 上書きを足す変更で、全体の選び方が空なら、上書きの項目の誤りにする。
 * 両方が当てはまるときは、誤りの項目をすべて返す。
 *
 * @param input 確かめる変更。値の型は問わない。
 * @param current 今の設定。項目をまたぐ決まりを確かめるために使う。
 * @returns 決まりに合えば送られた項目だけの変更を、合わなければ理由をすべて返す。
 */
export function validateFactorySettingsChanges(
  input: Partial<Record<keyof FactorySettings, unknown>>,
  current: FactorySettings,
): Result<Partial<FactorySettings>> {
  const errors: FieldError[] = [];
  const value: { -readonly [K in keyof FactorySettings]?: FactorySettings[K] } =
    {};

  for (const field of BOOLEAN_FIELDS) {
    const sent = input[field];
    if (typeof sent === "boolean") value[field] = sent;
    else if (sent !== undefined) errors.push({ field, code: "invalid_value" });
  }

  for (const field of TEXT_FIELDS) {
    const sent = input[field];
    if (sent === undefined) continue;
    const checked = checkIssueLabelPrefix(sent, field);
    if (checked.ok) value[field] = checked.value;
    else errors.push(...checked.errors);
  }

  for (const field of CHOICE_FIELDS) {
    const sent = input[field];
    if (sent === undefined) continue;
    if (isReviewDraft(sent)) value[field] = sent;
    else errors.push({ field, code: "invalid_value" });
  }

  for (const field of MODEL_FIELDS) {
    const sent = input[field];
    if (sent === undefined) continue;
    if (sent === null || isAgentModelAlias(sent)) value[field] = sent;
    else errors.push({ field, code: "invalid_value" });
  }

  for (const field of EFFORT_FIELDS) {
    const sent = input[field];
    if (sent === undefined) continue;
    if (sent === null || isAgentEffort(sent)) value[field] = sent;
    else errors.push({ field, code: "invalid_value" });
  }

  for (const rule of NUMBER_RULES) {
    const sent = input[rule.field];
    if (sent === undefined) continue;
    const checked = checkNumber(rule, sent);
    if ("error" in checked) errors.push(checked.error);
    else value[rule.field] = checked.value;
  }

  const next = { ...current, ...value };
  for (const { base, overrides } of OVERRIDES) {
    if (next[base] !== null) continue;
    const kept = overrides.filter((field) => next[field] !== null);
    // 変えた後の状態で、誤りの項目をすべて挙げる。1つ直したら、次の誤りを告げられる、という順にしない。
    // 今回の変更で足した上書きは、その項目の誤りにする。
    const added = kept.filter((field) => value[field] !== undefined);
    for (const field of added) errors.push({ field, code: "invalid_value" });
    // 保存してある上書きが残るなら、全体の選び方の項目も誤りにする。今回の変更が上書きを足していても、同じである。
    if (kept.length > added.length) {
      errors.push({ field: base, code: "invalid_value" });
    }
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}
