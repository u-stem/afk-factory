import {
  checkIssueLabelPrefix,
  DEFAULT_ISSUE_LABEL_PREFIX,
} from "@/server/domain/issue-label";
import type { FieldError, Result } from "@/server/domain/validation";

/** `ReviewMention` の値の一覧。画面の選択肢の並びでもある。 */
const REVIEW_MENTIONS = ["self", "author", "both", "none"] as const;

/** `ReviewDraft` の値の一覧。画面の選択肢の並びでもある。厳しい方から並べる。 */
export const REVIEW_DRAFTS = ["all", "others", "none"] as const;

/**
 * レビューを書くときに、だれを呼ぶか。
 *
 * - `self`: ログインしているユーザー本人
 * - `author`: PR を書いた人。Bot は呼ばない
 * - `both`: 本人と、PR を書いた人
 * - `none`: だれも呼ばない
 *
 * 自分が書いた PR では、`author` と `both` は、自分だけを呼ぶ。`none` は、だれも呼ばないままである。
 */
export type ReviewMention = (typeof REVIEW_MENTIONS)[number];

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
  /** レビューを書くときに、だれを `@` で呼ぶか(`ReviewMention`)。自分の PR では、`author` と `both` は自分だけを呼び、`none` はだれも呼ばない。 */
  readonly reviewMention: ReviewMention;
  /** レビューを、下書き(未送信のレビュー)で書くか、すぐ送るか(`ReviewDraft`)。下書きは、利用者が GitHub で読んで、送る。既定は `others`。 */
  readonly reviewDraft: ReviewDraft;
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
};

/** 設定をまだ保存していないときの値。 */
export const DEFAULT_FACTORY_SETTINGS: FactorySettings = {
  autoRun: false,
  keepAwake: true,
  issueIntake: false,
  pullRequestReview: false,
  pullRequestReviewPosting: false,
  reviewMention: "self",
  reviewDraft: "others",
  timeLimitMinutes: 60,
  budgetUsd: 10,
  usageThresholdPercent: 80,
  weeklyUsageThresholdPercent: 90,
  reviewBacklogLimit: 3,
  issueLabelPrefix: DEFAULT_ISSUE_LABEL_PREFIX,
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
] as const satisfies readonly (keyof FactorySettings)[];

// ラベルの接頭辞の項目。
const TEXT_FIELDS = [
  "issueLabelPrefix",
] as const satisfies readonly (keyof FactorySettings)[];

// 選択肢の項目。ここにも真偽の項目にも文字の項目にもない項目が、数の項目になる。
const CHOICE_FIELDS = [
  "reviewMention",
  "reviewDraft",
] as const satisfies readonly (keyof FactorySettings)[];

type NumberSettingKey = Exclude<
  keyof FactorySettings,
  | (typeof BOOLEAN_FIELDS)[number]
  | (typeof TEXT_FIELDS)[number]
  | (typeof CHOICE_FIELDS)[number]
>;

/**
 * 値が `ReviewMention` かを答える。DB の列は検査しないので、読み戻すときに使う。
 *
 * @param value 確かめる値。
 */
function isReviewMention(value: unknown): value is ReviewMention {
  return REVIEW_MENTIONS.some((mention) => mention === value);
}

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
 * 送られた項目だけを確かめる。省いた項目と undefined の項目は、今の値のまま残るので見ない。
 *
 * @param input 確かめる変更。値の型は問わない。
 * @returns 決まりに合えば送られた項目だけの変更を、合わなければ理由をすべて返す。
 */
export function validateFactorySettingsChanges(
  input: Partial<Record<keyof FactorySettings, unknown>>,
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
    if (field === "reviewMention" && isReviewMention(sent)) value[field] = sent;
    else if (field === "reviewDraft" && isReviewDraft(sent))
      value[field] = sent;
    else errors.push({ field, code: "invalid_value" });
  }

  for (const rule of NUMBER_RULES) {
    const sent = input[rule.field];
    if (sent === undefined) continue;
    const checked = checkNumber(rule, sent);
    if ("error" in checked) errors.push(checked.error);
    else value[rule.field] = checked.value;
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}
