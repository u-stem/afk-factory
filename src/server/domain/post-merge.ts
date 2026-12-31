import { isOneOf } from "@/server/domain/is-one-of";
import {
  flowOf,
  type WorkItemKind,
  type WorkItemStatus,
} from "@/server/domain/work-item";

/**
 * CI がないとみなすまでの長さ(ミリ秒)。マージを取り込んでから、この長さが過ぎても、チェックが1つも付かなければ CI がないとみなす。
 * マージのコミットへの push で、チェックは数秒から数分で付く。付かないリポジトリを、長く待たせないための長さである。
 */
export const POST_MERGE_CI_NONE_AFTER_MS = 10 * 60 * 1000;

/**
 * マージの後の CI が終わらないとき、人に知らせるまでの長さ(ミリ秒)。マージを取り込んだ時刻から数える。
 * 長い CI も3時間あれば終わる。過ぎても終わらないのは、止まっているか、読めていないかなので、人が見る。
 */
export const POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS = 3 * 60 * 60 * 1000;

const POST_MERGE_CI_VALUES = ["passed", "failed", "none"] as const;

/** マージのコミットの、マージの後の CI の結果。`none` は、リポジトリに CI がないこと。 */
export type PostMergeCi = (typeof POST_MERGE_CI_VALUES)[number];

/**
 * 値が、マージの後の CI の結果か。DB の列は検査しない文字列なので、読み戻すときに使う。
 *
 * @param value 確かめる値。
 */
export function isPostMergeCi(value: string): value is PostMergeCi {
  return isOneOf(POST_MERGE_CI_VALUES, value);
}

/**
 * 記録した結果を、新しい結果に書き換えてよいか。
 *
 * 決まっていなければ、どの結果も書ける。失敗だけは、後から成功に変えられる。CI を流し直して通ることがあるためである。
 * 失敗が `none` に変わることは認めない。付いていたチェックが消えても、通ったことにはならないためである。
 *
 * @param current 記録した結果。まだ決まっていなければ null。
 * @param next 新しい結果。
 */
export function canReplacePostMergeCi(
  current: PostMergeCi | null,
  next: PostMergeCi,
): boolean {
  return current === null || (current === "failed" && next === "passed");
}

/**
 * マージの後の CI を待つタスクの、様子。画面の知らせの帯と、`afktory show` の「マージ後」の行が使う。
 *
 * - `waiting`: 結果が出ていない。知らせるまでの長さ(`POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS`)は、まだ過ぎていない
 * - `pending`: 結果が出ないまま、知らせるまでの長さが過ぎた
 * - `passed`、`failed`、`none`: 決まった結果(`PostMergeCi`)
 */
export type PostMergeState = "waiting" | "pending" | PostMergeCi;

/**
 * マージの後に起きた、人に知らせる問題の一覧。
 *
 * `ci_failed` はマージの後の CI の失敗、`ci_pending` は CI が終わらないまま、知らせるまでの長さが過ぎたことである。
 * 問題がないことは、この一覧に含めない(`postMergeProblemOf` が null を返す)。
 */
export const POST_MERGE_PROBLEMS = ["ci_failed", "ci_pending"] as const;

/** マージの後に起きた、人に知らせる問題。 */
export type PostMergeProblem = (typeof POST_MERGE_PROBLEMS)[number];

/**
 * マージの後の CI を待つタスクの、様子を決める。
 *
 * 結果が決まっていれば、その結果である。決まっていなければ、マージを取り込んでからの長さで、待っているか(`waiting`)、終わらないか(`pending`)を決める。
 * 結果が決まっていなくて、マージの後の CI を待つ状態でもないタスク(完了にした後など)は、見せる様子がない。
 *
 * @param input `status` はタスクの状態。`ci` は結果。まだ決まっていなければ null。`mergedAt` はマージを取り込んだ時刻。
 * @param now 今の時刻。
 * @returns 様子。見せるものがなければ null。
 */
export function postMergeStateOf(
  input: {
    readonly status: WorkItemStatus;
    readonly ci: PostMergeCi | null;
    readonly mergedAt: Date;
  },
  now: Date,
): PostMergeState | null {
  if (input.ci !== null) return input.ci;
  if (input.status !== "merge_checking") return null;
  return now.getTime() - input.mergedAt.getTime() >=
    POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS
    ? "pending"
    : "waiting";
}

/**
 * 詳細が見せる、マージの後の CI の様子。
 *
 * `failed_unwatched` は、失敗が決まったまま待つタスクのリポジトリを、プロダクトから外したことである。
 * 見張らないので、後で CI が通っても、自動では完了にならない。画面と `afktory show` が、人のすることを言い分けるのに使う。
 */
export type PostMergeDetailState = PostMergeState | "failed_unwatched";

/**
 * 詳細が見せる、マージの後の CI の様子を決める。
 *
 * `postMergeStateOf` の様子のうち、失敗のまま待つタスクだけを、見張っているかで分ける。完了にしたタスクは分けない。
 *
 * @param input タスクの状態と、結果と、マージを取り込んだ時刻(`postMergeStateOf` と同じ)。`watched` は、実行のリポジトリを、今も登録しているか。
 * @param now 今の時刻。
 * @returns 様子。見せるものがなければ null。
 */
export function postMergeDetailStateOf(
  input: Parameters<typeof postMergeStateOf>[0] & { readonly watched: boolean },
  now: Date,
): PostMergeDetailState | null {
  const state = postMergeStateOf(input, now);
  return state === "failed" &&
    input.status === "merge_checking" &&
    !input.watched
    ? "failed_unwatched"
    : state;
}

/**
 * マージの後の CI を待つタスクの、人に知らせる問題を決める。
 *
 * 知らせるのは、CI の失敗と、CI が終わらないまま長さが過ぎたことだけである。待っている間と、完了にした後は、問題にしない。
 *
 * @param input タスクの状態と、結果と、マージを取り込んだ時刻(`postMergeStateOf` と同じ)。
 * @param now 今の時刻。
 * @returns 問題。知らせることがなければ null。
 */
export function postMergeProblemOf(
  input: Parameters<typeof postMergeStateOf>[0],
  now: Date,
): PostMergeProblem | null {
  if (input.status !== "merge_checking") return null;
  switch (postMergeStateOf(input, now)) {
    case "failed":
      return "ci_failed";
    case "pending":
      return "ci_pending";
    case "waiting":
    case "passed":
    case "none":
    case null:
      return null;
  }
}

/**
 * マージの後の CI を待ってから完了にするタスクかを答える。
 *
 * 実装の流れのタスクで、マージのコミットを記録したものだけである。初期設定のタスクと、マージのコミットを記録できなかったマージは、待たずに完了にする。
 *
 * @param kind タスクの種別。
 * @param mergeCommitSha 記録したマージのコミットの SHA。記録できなければ undefined。
 */
export function waitsForPostMergeCi(
  kind: WorkItemKind,
  mergeCommitSha: string | undefined,
): boolean {
  return flowOf(kind) === "implementation" && mergeCommitSha !== undefined;
}

/**
 * GitHub が答えた、コミットのチェックの状態。
 *
 * `success` と `failure` は終わった結果、`pending` はまだ終わっていないこと、
 * `none` は、コミットにチェックが1つも付いていないこと。
 * `cancelled` は、集まりの状態は失敗だが、失敗したチェックはなく、取り消されたチェックだけがあること。
 * 後のマージが、先のコミットの CI を取り消したときに起きる。
 */
export type MergeCheckState =
  "success" | "failure" | "pending" | "none" | "cancelled";

/**
 * 既定のブランチの先頭の、チェックの状態と、あるコミットを含むか。
 * 取り消されたか、失敗したマージのコミットを、先頭の CI で決めるために読む。
 */
export type DefaultBranchHead = {
  /** 先頭のコミットのチェックの状態。マージのコミットと同じ決め方である。 */
  readonly state: MergeCheckState;
  /** 先頭が、そのマージのコミットを含むか。 */
  readonly containsCommit: boolean;
};

/** 既定のブランチの先頭のコミットと、CI の落ちた手順。CI と同じコマンドの点検を、早めるために読む。 */
export type DefaultBranchCi = {
  /** 先頭のコミットの SHA。 */
  readonly headSha: string;
  /** 落ちた手順の名前。落ちた手順がなければ空。リポジトリのワークフローが決めた文字列である。 */
  readonly failedSteps: readonly string[];
};

/**
 * チェックの状態から、マージの後の CI の結果を決める。
 *
 * 成功は `passed`、失敗は `failed` である。まだ終わっていなければ、決めずに次の回に任せる。
 * 取り消されたもの(`cancelled`)も、ここでは決めない。既定のブランチの先頭で決める(`judgeByDefaultBranchHead`)。
 * チェックがないときは、マージを取り込んでから `POST_MERGE_CI_NONE_AFTER_MS` が過ぎていれば `none` にする。
 * 過ぎていなければ、CI がまだ始まっていないだけかもしれないので、決めずに次の回に任せる。
 *
 * @param state GitHub が答えた、チェックの状態。
 * @param mergedAt マージを取り込んだ時刻。
 * @param now 今の時刻。
 * @returns 結果。決めずに待つときは null。
 */
export function judgePostMergeCi(
  state: MergeCheckState,
  mergedAt: Date,
  now: Date,
): PostMergeCi | null {
  switch (state) {
    case "success":
      return "passed";
    case "failure":
      return "failed";
    case "pending":
    case "cancelled":
      return null;
    case "none":
      return now.getTime() - mergedAt.getTime() > POST_MERGE_CI_NONE_AFTER_MS
        ? "none"
        : null;
  }
}

/**
 * マージのコミットの CI の結果を、既定のブランチの先頭で決める。
 *
 * CI が取り消されたコミットの結果と、失敗したコミットのタスクを完了にしてよいかを決めるのに使う。
 * 先頭がそのコミットを含み、先頭の CI が通っていれば `passed`、失敗していれば `failed` である。
 * 先頭が含んでいないとき、先頭の CI が終わっていないとき、チェックがないとき、先頭も取り消されたとき、
 * 先頭を読めなかったときは、決めずに次の回に任せる。
 * 含むコミットの変更は、先頭の CI が通れば、通ったことになるためである。
 *
 * @param head 既定のブランチの先頭。読めなかったときは null。
 * @returns 結果。決めずに待つときは null。
 */
export function judgeByDefaultBranchHead(
  head: DefaultBranchHead | null,
): PostMergeCi | null {
  if (head === null || !head.containsCommit) return null;
  switch (head.state) {
    case "success":
      return "passed";
    case "failure":
      return "failed";
    case "pending":
    case "none":
    case "cancelled":
      return null;
  }
}
