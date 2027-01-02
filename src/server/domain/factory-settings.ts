import {
  type AgentEffort,
  isAgentEffort,
  isAgentModelAlias,
} from "@/server/domain/agent-model";
import { isCodexModel } from "@/server/domain/codex-model";
import {
  checkCommitSignature,
  COMMIT_TRAILER,
  type CommitSignatureFieldError,
} from "@/server/domain/commit-signature";
import { COUNT_LIMIT_RULES } from "@/server/domain/count-limits";
import { isOneOf } from "@/server/domain/is-one-of";
import {
  checkIssueLabelPrefix,
  DEFAULT_ISSUE_LABEL_PREFIX,
} from "@/server/domain/issue-label";
import { type LaunchModel, sameCli } from "@/server/domain/launch-model";
import {
  DEFAULT_LIMIT_SETTINGS,
  type LimitSettings,
} from "@/server/domain/limit-overrides";
import {
  type CanceledWorkDays,
  isCanceledWorkDays,
} from "@/server/domain/retention";
import { STAGE_LIMIT_RULES } from "@/server/domain/stage-limits";
import type { FieldError, Result } from "@/server/domain/validation";

/** `ReviewDraft` の値の一覧。画面の選択肢の並びでもある。厳しい方から並べる。 */
export const REVIEW_DRAFTS = ["all", "others", "none"] as const;

/**
 * レビューを、送らない下書きで書くか、すぐ送るか。
 *
 * - `all`: すべてのレビューを下書きで書く。自分の PR も含む。全部の文を、GitHub で読んでから送りたい人向け
 * - `others`: ほかの人が書いた PR と、フォークから出されたすべての PR は、下書きで書く。自分が書いた同じリポジトリの PR は、すぐ送る
 * - `none`: すべてすぐに送信する。ほかの人の PR にも、読まれる前に、レビューが載る
 */
export type ReviewDraft = (typeof REVIEW_DRAFTS)[number];

/** `ParallelRuns` の値の一覧。画面の選択肢の並びでもある。 */
export const PARALLEL_RUNS = [1, 2, 3] as const;

/** 同時に進められる実行の数。1 なら、1つずつ進める。 */
type ParallelRuns = (typeof PARALLEL_RUNS)[number];

/** `ParallelWrites` の値の一覧。画面の選択肢の並びでもある。 */
export const PARALLEL_WRITES = [1, 2] as const;

/**
 * 同じリポジトリで、同時に PR を書ける実行の数。1 なら、1つずつ書く。
 *
 * 3以上は許さない。衝突とテストの順番待ちの記録を読んでから決めるため。
 */
type ParallelWrites = (typeof PARALLEL_WRITES)[number];

/** `ParallelDockerRuns` の値の一覧。画面の選択肢の並びでもある。 */
export const PARALLEL_DOCKER_RUNS = [1, 2] as const;

/**
 * 同時に VM を使える実行の数。
 *
 * 3以上は許さない。VM は Mac のメモリの半分を分け合うので、1台の分が足りなくなるため。
 */
type ParallelDockerRuns = (typeof PARALLEL_DOCKER_RUNS)[number];

/** `AutoUpdateIntervalHours` の値の一覧。画面の選択肢の並びでもある。 */
export const AUTO_UPDATE_INTERVAL_HOURS = [0, 1, 3, 6, 12, 24] as const;

/** 前の更新が終わってから、次の自動の更新まで空ける時間(時間)。0 なら、空けない。 */
type AutoUpdateIntervalHours = (typeof AUTO_UPDATE_INTERVAL_HOURS)[number];

/**
 * 提案から作るタスクの行き先。プロダクトと、そのプロダクトの作業するリポジトリの組。
 *
 * プロダクトが消えるか、リポジトリが外れたら、使う場面では行き先がないものとして扱う(`resolveAuditItemDestination`)。
 */
export type AuditItemDestination = {
  readonly productId: string;
  /** 作業するリポジトリの正式な表記(`owner/name`)。 */
  readonly repository: string;
};

/**
 * ファクトリー全体の設定。画面から変えられる。
 *
 * 工程ごとの上限(`StageLimitSettings`)は、1回の実行の上限の内側で効く。
 * 回数と件数の上限(`CountLimitSettings`)は、続けるか、新しく足すかを決めるときに読む。下げても、今あるタスクと、動いている実行には触れない。
 * どちらも、既定と違う値だけを保存する。
 * 金額と時間の上限の値は、MCP の入口には出さない。
 */
export type FactorySettings = LimitSettings & {
  /** true なら、進行中の実行がなく、確認待ちと入力待ちのタスクが合わせて上限(`reviewBacklogLimit`)に達していないときに、次のタスクを自動で始める。 */
  readonly autoRun: boolean;
  /** true なら、実行か点検の間と、実行を待っている間に、Mac のスリープを防ぐ。false なら、いつも防がない。席を離れている間も止まらないことがファクトリーの目的なので、既定は true。 */
  readonly keepAwake: boolean;
  /**
   * true なら、ファクトリーが、登録したリポジトリの Issue を読み、ラベルを付けた Issue を、タスクとして足す。
   * 入れると、人が足さなくても作業が始まりうる。そのため、利用者の側の MCP の入口からは入れられない。既定は false。
   */
  readonly issueIntake: boolean;
  /**
   * true なら、ファクトリーが、登録したリポジトリの PR を読み、ラベルを付けた PR を、レビューのタスクとして足す。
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
   * true なら、ファクトリーが作った PR のレビューの指摘を、元のタスクの修正として自動で渡す。
   * 「PR のレビュー」(`pullRequestReview`)が切れている間は、入っていても、渡さない。既定は true。
   * 入れても、GitHub には何も書かず、ほかの人の PR の指摘も渡さない。切る操作も、利用者の側の MCP の入口には出さない。
   */
  readonly reviewFindingFix: boolean;
  /**
   * true なら、PR を作る実装の実行が、PR を作る前に、自分の変更を新しいセッションでレビューし、結果を記録して、見つけた指摘を直す。
   * 直さなかった指摘は、PR の本文に書く。「PR のレビュー」(`pullRequestReview`)とは独立で、切れていても働く。
   * 費用がかかるので、既定は false。切る操作と入れる操作は、利用者の側の MCP の入口には出さない。
   */
  readonly prePrReview: boolean;
  /**
   * true なら、ファクトリーが、マージされた自分の PR を、見直す調査のタスクとして足す(`merged-audit.ts`)。注意が必要な変更と、大きい変更の PR は1日の数を限らずに、ほかは1日の数の上限(`auditDailySampleLimit`)まで選ぶ。
   * 足したタスクは、ふつうの調査と同じにエージェントを起こすので、費用がかかる。そのため、既定は false で、入れる操作と切る操作は、利用者の側の MCP の入口には出さない。
   * 切れている間は、何も読まず、何も足さない。
   */
  readonly mergedAudit: boolean;
  /**
   * true なら、MCP の入口が、要件と設計の確認で止まった実行を、読んで承認し、やり直させるツールを持つ。切れば、そのツールは一覧にない。
   * エージェントが自分で制限を解けないよう、切り替えられるのは画面だけである。この Mac でシェルを使えるものは、止められない。既定は true。
   */
  readonly mcpDocumentApproval: boolean;
  /**
   * true なら、MCP の入口が、確認待ちの結果と、答えていない入力待ちと、元の Issue の変化を読んで、確認し、答えるツールを持つ。入力待ちのタスクの中止とやり直しと、確認待ちの調査とレビューのやり直しもできる。切れば、そのツールは一覧にない。
   * エージェントが自分で制限を解けないよう、切り替えられるのは画面だけである。この Mac でシェルを使えるものは、止められない。既定は true。
   */
  readonly mcpResultAnswers: boolean;
  /**
   * true なら、MCP の入口が、修正依頼、衝突の解消の依頼、再レビュー、監査の依頼と、自動進行を入れるツールを持ち、追加と変更の入力で流れを選べる。切れば、そのツールと欄はない。
   * エージェントが自分で制限を解けないよう、切り替えられるのは画面だけである。この Mac でシェルを使えるものは、止められない。既定は true。
   */
  readonly mcpWorkRequests: boolean;
  /**
   * true なら、MCP の入口が、PR を閉じる、レビューを投稿する、マージの後に残った Issue を閉じるか残す、のツールを持つ。切れば、そのツールはない。
   * どれも、利用者の GitHub のアカウントで、外へ働きかける。
   * エージェントが自分で制限を解けないよう、切り替えられるのは画面だけである。この Mac でシェルを使えるものは、止められない。既定は true。
   */
  readonly mcpGithubWrites: boolean;
  /**
   * true なら、MCP の入口が、CI のファイルの変更で push の前に止めた実行の、差分を読むツールと、push を許すツールを持つ。切れば、そのツールはない。
   * 既定は false。変えた CI は、マージの前に動き、リポジトリの秘密に届きうるためである。
   * エージェントが自分で制限を解けないよう、切り替えられるのは画面だけである。この Mac でシェルを使えるものは、止められない。
   */
  readonly mcpWorkflowApproval: boolean;
  /**
   * true なら、サーバーが、新しいリリースを見つけたとき、動いている作業がない合間に、自分で更新を始める(`update-run.ts`)。
   * 入れると、main に入ったリリースのコードが、人が押さなくても、この Mac で動く。そのため、利用者の側の MCP の入口からは入れられない。
   * 自動進行(`autoRun`)とは別で、自動進行が切れていても働く。既定は false。
   */
  readonly autoUpdate: boolean;
  /**
   * 前の更新が終わってから、次に自動で更新するまで空ける時間(時間)。0 なら、空けない。
   * 効くのは、自動の更新だけである。人が始める更新は待たせない。自動の更新が切れている間は、値を残すだけである。
   */
  readonly autoUpdateIntervalHours: AutoUpdateIntervalHours;
  /** 1回の実行に使える時間の上限(分)。 */
  readonly timeLimitMinutes: number;
  /** 1回の実行に使える金額の上限(米ドル)。 */
  readonly budgetUsd: number;
  /** 5時間の枠の使用率(%)がこの値に達したら、新しい実行を始めない。 */
  readonly usageThresholdPercent: number;
  /** 週の枠(5時間の枠以外の枠)の使用率(%)がこの値に達したら、新しい実行を始めない。 */
  readonly weeklyUsageThresholdPercent: number;
  /** PR の確認待ちのタスクと、人の答えを待っている入力待ちのタスクが、合わせてこの数に達したら、新しい実行を始めない。人の確認が追いつかなくなるのを防ぐため。 */
  readonly reviewBacklogLimit: number;
  /**
   * 同時に進められる実行の数。1 なら、今までどおり、1つずつ進める。
   * 下げても、動いている実行は止めない。空くまで、新しい実行を始めない。
   * 上限を数えるものは、動いている実行を数えないので、この数より1つ少ない分だけ、上限を超えて着手しうる(`docs/factory/limits.md`)。
   */
  readonly parallelRuns: ParallelRuns;
  /**
   * 同じリポジトリで、同時に PR を書ける実行の数。1 なら、今までどおり、1つずつ書く。
   * 同時に進められる実行の数(`parallelRuns`)を超えては進まない。
   * 下げても、動いている実行は止めない。書く実行が、この数より少なくなるまで、同じリポジトリで新しく書く実行を始めない。
   */
  readonly parallelWrites: ParallelWrites;
  /**
   * Docker を使うリポジトリの実行を、同時に進められる数。1台の VM の大きさも、この数で決まる(`sandboxSizeOf`)。
   * 同時に進められる実行の数(`parallelRuns`)を超えては進まない。
   * 下げても、動いている実行は止めない。変えても、もうある VM の大きさは変わらない。
   */
  readonly parallelDockerRuns: ParallelDockerRuns;
  /**
   * 利用者が中止したタスクの、作業のフォルダとブランチを残す日数。過ぎると片付け、中止を「元に戻す」で続けられなくなる。
   * 変えると、前に中止したものにも効く。タスクそのものと、作業ログは消さない。
   * MCP の入口からは変えられない。エージェントが、人の残した作業を消せないようにするため。
   */
  readonly canceledWorkDays: CanceledWorkDays;
  /** Issue のラベル(`<接頭辞>-agent`)の接頭辞。プロダクトが自分の接頭辞を決めていなければ、この値を使う。決まりは `issue-label.ts` にある。 */
  readonly issueLabelPrefix: string;
  /**
   * 繰り返し挙がった監査の提案を、タスクとして足す行き先。null なら足さない。既定は null。
   * 監査は、ファクトリー自身のコードも、プロダクトの拡張リポジトリも読めない。案を直す先は、監査の側からは決められないので、人が決める。
   * 拡張リポジトリは、タスクのリポジトリに選べないので、行き先にできない。
   * 新しいモデルが動いたときの、指示を見直すタスクも、この行き先に足す(`model-review.ts`)。null の間は足さない。
   * MCP の入口からは変えられない。エージェントが、タスクの作られる先を、自分で決められないようにするため。
   */
  readonly auditItemDestination: AuditItemDestination | null;
  /**
   * 基本のモデルの別名。null なら渡さず、claude の既定のモデルで動く。
   * 作業の目的(`LaunchPurpose`)ごとの上書きは、下の `plan…`、`review…`、`text…`、`readiness…` である。上書きが空の目的は、基本と同じになる。
   */
  readonly agentModel: LaunchModel | null;
  /** 要件と設計の起動に渡すモデル。null なら `agentModel` と同じ。`agentModel` が null のときは、選べない。 */
  readonly planModel: LaunchModel | null;
  /** レビューの起動に渡すモデル。null なら `agentModel` と同じ。`agentModel` が null のときは、選べない。 */
  readonly reviewModel: LaunchModel | null;
  /** PR の本文と回答の起動に渡すモデル。null なら `agentModel` と同じ。`agentModel` が null のときは、選べない。`agentModel` と同じ CLI のものに限る(`sameCli`)。 */
  readonly textModel: LaunchModel | null;
  /** 進め方の判断の起動に渡すモデル。null なら `agentModel` と同じ。`agentModel` が null のときは、選べない。 */
  readonly readinessModel: LaunchModel | null;
  /** 起動に渡す effort。null なら渡さず、claude の既定で動く。 */
  readonly agentEffort: AgentEffort | null;
  /**
   * レビューの起動に渡す effort。null なら `agentEffort` と同じ。`agentEffort` が null のときも選べる。
   * ほかの目的の上書きは持たない。レビューだけが持つ理由は、`docs/factory/agent.md` の「選び方」にある。
   */
  readonly reviewEffort: AgentEffort | null;
  /**
   * ファクトリーが関わったコミットの末尾に付ける署名。整えた後の値を持つ。決まりは `commit-signature.ts` にある。
   * 実行を足すときに実行へ写すので、変えた値は、その後に足した実行から使う。拡張リポジトリのテンプレートのコミットには、作る時点の値を使う。
   * MCP の入口からは変えられない。エージェントが、ファクトリーのコミットを見分ける印を、自分で決められないようにするため。
   */
  readonly commitSignature: string;
};

/** 設定の変更が、決まりに合わない理由。 */
export type FactorySettingsFieldError = FieldError | CommitSignatureFieldError;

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
  mcpDocumentApproval: true,
  mcpResultAnswers: true,
  mcpWorkRequests: true,
  mcpGithubWrites: true,
  mcpWorkflowApproval: false,
  autoUpdate: false,
  autoUpdateIntervalHours: 3,
  timeLimitMinutes: 60,
  budgetUsd: 10,
  usageThresholdPercent: 80,
  weeklyUsageThresholdPercent: 90,
  reviewBacklogLimit: 3,
  parallelRuns: 1,
  parallelWrites: 1,
  parallelDockerRuns: 1,
  canceledWorkDays: 30,
  issueLabelPrefix: DEFAULT_ISSUE_LABEL_PREFIX,
  auditItemDestination: null,
  agentModel: null,
  planModel: null,
  reviewModel: null,
  textModel: null,
  readinessModel: null,
  agentEffort: null,
  reviewEffort: null,
  commitSignature: COMMIT_TRAILER,
  ...DEFAULT_LIMIT_SETTINGS,
};

// 1回の実行の上限の決まり。プロダクトの上書きも、同じ決まりを使う(`checkRunLimit`)。
const RUN_LIMIT_RULES = {
  timeLimitMinutes: {
    field: "timeLimitMinutes",
    min: 5,
    max: 480,
    integer: true,
  },
  budgetUsd: { field: "budgetUsd", min: 0.5, max: 100, integer: false },
} as const;

// 上限などの決まりは、ここの表だけに書く。画面と presentation には書かない。
const NUMBER_RULES = [
  RUN_LIMIT_RULES.timeLimitMinutes,
  RUN_LIMIT_RULES.budgetUsd,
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
  "mcpDocumentApproval",
  "mcpResultAnswers",
  "mcpWorkRequests",
  "mcpGithubWrites",
  "mcpWorkflowApproval",
  "autoUpdate",
] as const satisfies readonly (keyof FactorySettings)[];

// ラベルの接頭辞の項目。
const TEXT_FIELDS = [
  "issueLabelPrefix",
] as const satisfies readonly (keyof FactorySettings)[];

// コミットの署名の項目。
const SIGNATURE_FIELDS = [
  "commitSignature",
] as const satisfies readonly (keyof FactorySettings)[];

// 一覧の値だけを受ける項目。確かめ方は `LISTED_CHECKS` にある。数の項目は、`NumberSettingKey` が除かない残りの項目である。
const LISTED_FIELDS = [
  "reviewDraft",
  "parallelRuns",
  "parallelWrites",
  "parallelDockerRuns",
  "canceledWorkDays",
  "autoUpdateIntervalHours",
] as const satisfies readonly (keyof FactorySettings)[];

type ListedField = (typeof LISTED_FIELDS)[number];

// モデルの項目。null(渡さない)か、別名の一覧(`AGENT_MODEL_ALIASES`)の値か、codex のモデル(`CODEX_MODELS`)である。
const MODEL_FIELDS = [
  "agentModel",
  "planModel",
  "reviewModel",
  "textModel",
  "readinessModel",
] as const satisfies readonly (keyof FactorySettings)[];

// 行き先の項目。null(作らない)か、プロダクトの ID とリポジトリの組である。
const DESTINATION_FIELDS = [
  "auditItemDestination",
] as const satisfies readonly (keyof FactorySettings)[];

// effort の項目。null(渡さない)か、`AGENT_EFFORTS` の値である。
const EFFORT_FIELDS = [
  "agentEffort",
  "reviewEffort",
] as const satisfies readonly (keyof FactorySettings)[];

// 目的ごとのモデルの上書きは、基本のモデルが決まっているときだけ決められる。
// 理由: 続けた起動(`--resume`)は、モデルを渡さないと、前の起動のモデルのまま動く。
// どれか1つの起動がモデルを選んだら、すべての起動が選ばないと、起動の順で、動くモデルが変わってしまう。
const OVERRIDES = [
  {
    base: "agentModel",
    overrides: ["planModel", "reviewModel", "textModel", "readinessModel"],
  },
] as const satisfies readonly {
  readonly base: keyof FactorySettings;
  readonly overrides: readonly (keyof FactorySettings)[];
}[];

type NumberSettingKey = Exclude<
  keyof FactorySettings,
  | (typeof BOOLEAN_FIELDS)[number]
  | (typeof TEXT_FIELDS)[number]
  | (typeof SIGNATURE_FIELDS)[number]
  | ListedField
  | (typeof MODEL_FIELDS)[number]
  | (typeof EFFORT_FIELDS)[number]
  | (typeof DESTINATION_FIELDS)[number]
>;

/**
 * 値が `AuditItemDestination` かを答える。形だけを見る。プロダクトとリポジトリが実在するかは、見ない。
 *
 * @param value 確かめる値。
 */
export function isAuditItemDestination(
  value: unknown,
): value is AuditItemDestination {
  if (typeof value !== "object" || value === null) return false;
  if (!("productId" in value) || !("repository" in value)) return false;
  return (
    Object.keys(value).length === 2 &&
    typeof value.productId === "string" &&
    value.productId !== "" &&
    typeof value.repository === "string" &&
    value.repository !== ""
  );
}

/**
 * 2つの行き先が同じかを答える。どちらも null なら同じ。
 *
 * @param a 比べる行き先。
 * @param b 比べる行き先。
 */
export function sameAuditItemDestination(
  a: AuditItemDestination | null,
  b: AuditItemDestination | null,
): boolean {
  if (a === null || b === null) return a === b;
  return a.productId === b.productId && a.repository === b.repository;
}

/**
 * 値が `ParallelRuns` かを答える。
 *
 * @param value 確かめる値。
 */
function isParallelRuns(value: unknown): value is ParallelRuns {
  return isOneOf(PARALLEL_RUNS, value);
}

/**
 * 値が `ParallelWrites` かを答える。
 *
 * @param value 確かめる値。
 */
function isParallelWrites(value: unknown): value is ParallelWrites {
  return isOneOf(PARALLEL_WRITES, value);
}

/**
 * 値が `ParallelDockerRuns` かを答える。
 *
 * @param value 確かめる値。
 */
function isParallelDockerRuns(value: unknown): value is ParallelDockerRuns {
  return isOneOf(PARALLEL_DOCKER_RUNS, value);
}

/**
 * 値が `AutoUpdateIntervalHours` かを答える。
 *
 * @param value 確かめる値。
 */
function isAutoUpdateIntervalHours(
  value: unknown,
): value is AutoUpdateIntervalHours {
  return isOneOf(AUTO_UPDATE_INTERVAL_HOURS, value);
}

/**
 * 値が `ReviewDraft` かを答える。DB の列は検査しないので、読み戻すときに使う。
 *
 * @param value 確かめる値。
 */
export function isReviewDraft(value: unknown): value is ReviewDraft {
  return isOneOf(REVIEW_DRAFTS, value);
}

type NumberRule = (
  typeof NUMBER_RULES | typeof STAGE_LIMIT_RULES | typeof COUNT_LIMIT_RULES
)[number];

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
 * 1回の実行の上限の値が、ファクトリー全体の設定の同じ項目と同じ決まりに合うかを確かめる。
 *
 * プロダクトの上書き(`product-run-limits.ts`)が、全体の設定と同じ範囲を使うために呼ぶ。
 *
 * @param field 上限の項目。
 * @param value 確かめる値。型は問わない。
 * @returns 合えば値を、数でなければ `invalid_value` を、範囲か整数の決まりに合わなければ `out_of_range` を返す。
 */
export function checkRunLimit(
  field: "timeLimitMinutes" | "budgetUsd",
  value: unknown,
): { readonly value: number } | { readonly error: FieldError } {
  return checkNumber(RUN_LIMIT_RULES[field], value);
}

// 確かめ終えた項目を足していく、設定への変更。
type MutableChanges = {
  -readonly [K in keyof FactorySettings]?: FactorySettings[K];
};

// 一覧の値だけを受ける項目の、確かめ方。
const LISTED_CHECKS: {
  readonly [K in ListedField]: (value: unknown) => value is FactorySettings[K];
} = {
  reviewDraft: isReviewDraft,
  parallelRuns: isParallelRuns,
  parallelWrites: isParallelWrites,
  parallelDockerRuns: isParallelDockerRuns,
  canceledWorkDays: isCanceledWorkDays,
  autoUpdateIntervalHours: isAutoUpdateIntervalHours,
};

// 一覧の値だけを受ける項目1つを確かめる。合えば `changes` に、合わなければ `errors` に足す。
function checkListedField<K extends ListedField>(
  field: K,
  sent: unknown,
  changes: MutableChanges,
  errors: FactorySettingsFieldError[],
): void {
  if (sent === undefined) return;
  const isListed: (value: unknown) => value is FactorySettings[K] =
    LISTED_CHECKS[field];
  if (isListed(sent)) changes[field] = sent;
  else errors.push({ field, code: "invalid_value" });
}

function checkListedFields(
  input: Partial<Record<keyof FactorySettings, unknown>>,
  changes: MutableChanges,
  errors: FactorySettingsFieldError[],
): void {
  for (const field of LISTED_FIELDS) {
    checkListedField(field, input[field], changes, errors);
  }
}

function checkModelFields(
  input: Partial<Record<keyof FactorySettings, unknown>>,
  changes: MutableChanges,
  errors: FactorySettingsFieldError[],
): void {
  for (const field of MODEL_FIELDS) {
    const sent = input[field];
    if (sent === undefined) continue;
    if (sent === null || isAgentModelAlias(sent) || isCodexModel(sent)) {
      changes[field] = sent;
    } else errors.push({ field, code: "invalid_value" });
  }
}

// PR の本文と回答のモデルで、基本のモデルが始めたセッションを続けられるか。
function textContinuesBase({
  agentModel,
  textModel,
}: Pick<FactorySettings, "agentModel" | "textModel">): boolean {
  return (
    agentModel === null || textModel === null || sameCli(agentModel, textModel)
  );
}

// 変えた後の設定(`next`)で、基本のモデルと上書きの組が、決まりに合うかを確かめる。
function checkModelsTogether(
  next: FactorySettings,
  value: MutableChanges,
  errors: FactorySettingsFieldError[],
): void {
  for (const { base, overrides } of OVERRIDES) {
    if (next[base] !== null) continue;
    const kept = overrides.filter((field) => next[field] !== null);
    // 変えた後の状態で、誤りの項目をすべて挙げる。1つ直したら、次の誤りを告げられる、という順にしない。
    // 今回の変更で足した上書きは、その項目の誤りにする。
    const added = kept.filter((field) => value[field] !== undefined);
    for (const field of added) errors.push({ field, code: "invalid_value" });
    // 保存してある上書きが残るなら、基本のモデルの項目も誤りにする。今回の変更が上書きを足していても、同じである。
    if (kept.length > added.length) {
      errors.push({ field: base, code: "invalid_value" });
    }
  }
  if (!textContinuesBase(next)) {
    // 今回の変更で選んだ方を、誤りにする。
    const field = value.textModel === undefined ? "agentModel" : "textModel";
    errors.push({ field, code: "invalid_value" });
  }
}

/**
 * 設定への変更が、決まりに合うかを確かめる。
 *
 * 送られた項目だけを、1つずつ確かめる。省いた項目と undefined の項目は、今の値のまま残るので見ない。
 * 項目をまたぐ決まりは、変えた後の設定(今の設定に変更を重ねたもの)で確かめる。
 * 目的ごとのモデルの上書きは、基本のモデルが空のままでは、決められない(`OVERRIDES`)。
 * 上書きが残っているのに基本のモデルを空にする変更は、基本のモデルの項目の誤りにする。
 * 上書きを足す変更で、基本のモデルが空なら、上書きの項目の誤りにする。
 * 両方が当てはまるときは、誤りの項目をすべて返す。
 * PR の本文と回答のモデルは、基本のモデルと同じ CLI のものに限る。実装のセッションを続ける起動で、セッションは、始めた CLI でしか続けられないためである。
 *
 * @param input 確かめる変更。値の型は問わない。
 * @param current 今の設定。項目をまたぐ決まりを確かめるために使う。
 * @returns 決まりに合えば送られた項目だけの変更(コミットの署名は、整えた値)を、合わなければ理由をすべて返す。
 */
export function validateFactorySettingsChanges(
  input: Partial<Record<keyof FactorySettings, unknown>>,
  current: FactorySettings,
): Result<Partial<FactorySettings>, FactorySettingsFieldError> {
  const errors: FactorySettingsFieldError[] = [];
  const value: MutableChanges = {};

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

  for (const field of SIGNATURE_FIELDS) {
    const sent = input[field];
    if (sent === undefined) continue;
    const checked = checkCommitSignature(sent, field);
    if (checked.ok) value[field] = checked.value;
    else errors.push(...checked.errors);
  }

  checkListedFields(input, value, errors);

  for (const field of DESTINATION_FIELDS) {
    const sent = input[field];
    if (sent === undefined) continue;
    // 余計な項目を持つ値は断る。保存するときに、決めた2つの項目だけを書くため。
    if (sent === null || isAuditItemDestination(sent)) {
      value[field] =
        sent === null
          ? null
          : { productId: sent.productId, repository: sent.repository };
    } else errors.push({ field, code: "invalid_value" });
  }

  checkModelFields(input, value, errors);

  for (const field of EFFORT_FIELDS) {
    const sent = input[field];
    if (sent === undefined) continue;
    if (sent === null || isAgentEffort(sent)) value[field] = sent;
    else errors.push({ field, code: "invalid_value" });
  }

  for (const rule of [
    ...NUMBER_RULES,
    ...STAGE_LIMIT_RULES,
    ...COUNT_LIMIT_RULES,
  ]) {
    const sent = input[rule.field];
    if (sent === undefined) continue;
    const checked = checkNumber(rule, sent);
    if ("error" in checked) errors.push(checked.error);
    else value[rule.field] = checked.value;
  }

  const next = { ...current, ...value };
  checkModelsTogether(next, value, errors);

  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}
