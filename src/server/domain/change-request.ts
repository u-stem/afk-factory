import { isOneOf } from "@/server/domain/is-one-of";
import { type FindingDepth } from "@/server/domain/pull-request-review";
import type { FindingLabel } from "@/server/domain/pull-request-review";
import {
  RUN_LIMIT_LABELS,
  RUN_LIMITS,
  type RunLimit,
} from "@/server/domain/run";
import { countGraphemes, type Result } from "@/server/domain/validation";
import {
  DESCRIPTION_MAX_LENGTH,
  flowOf,
  type WorkItemKind,
  type WorkItemStatus,
} from "@/server/domain/work-item";

export const CHANGE_REQUEST_ENTRY_KINDS = [
  "screen",
  "conflict",
  "auto_conflict",
  "auto_ci",
  "review_comment",
  "review",
  "issue_comment",
  "review_finding",
  "delegated",
  "delegated_conflict",
] as const;

/**
 * 依頼の中身の種別。
 *
 * - `screen`: ファクトリーの画面か CLI で打った文
 * - `conflict`: PR と既定のブランチの衝突を、解消してほしいという依頼。文は決まっている(`CONFLICT_ENTRY_BODY`)。専用の入口からだけ作る
 * - `auto_conflict`: 同じ依頼を、人に代わってファクトリーが並べたもの。文は決まっている(`AUTO_CONFLICT_ENTRY_BODY`)。PR の取り込みの回だけが作る。人の入口からは作れない
 * - `auto_ci`: 落ちた CI を直してほしいという、ファクトリーが並べた依頼。文は決まっている(`AUTO_CI_ENTRY_BODY`)。CI の失敗の見張りだけが作る。人の入口からは作れない。直す失敗の先頭のコミットを、出どころ(`ci`)に持つ
 * - `review_comment`: PR の差分に付いたレビューのコメント
 * - `review`: レビューの本文
 * - `issue_comment`: PR の会話のコメント
 * - `review_finding`: ファクトリーが作った PR への、ファクトリーのレビューの指摘。レビューのタスクの記録から、ファクトリーが自分で並べる。GitHub の列を持たない
 * - `delegated`: 利用者が判断を任せたエージェントが、MCP の入口から打った文。GitHub の列を持たない
 * - `delegated_conflict`: 同じエージェントが MCP の入口から頼んだ、衝突の解消。文は `conflict` と同じ決まった文(`CONFLICT_ENTRY_BODY`)
 *
 * `change_request_entries.kind` は CHECK を付けず、この値で決める。
 */
export type ChangeRequestEntryKind =
  (typeof CHANGE_REQUEST_ENTRY_KINDS)[number];

/**
 * 値が `ChangeRequestEntryKind` かを答える。DB の種別の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isChangeRequestEntryKind(
  value: string,
): value is ChangeRequestEntryKind {
  return isOneOf(CHANGE_REQUEST_ENTRY_KINDS, value);
}

/**
 * 依頼の中身の出どころ。種別は、6つの出どころのどれかに属する。
 *
 * - `human`: 人が今頼んだ(`screen`、`conflict`)。GitHub の列を持たない
 * - `github`: GitHub のコメントから受け取った(`review_comment`、`review`、`issue_comment`)。GitHub の列を必ず持つ
 * - `factory`: ファクトリーが人に代わって並べた衝突の解消(`auto_conflict`)。GitHub の列を持たない
 * - `ci`: ファクトリーが並べた、落ちた CI の修正(`auto_ci`)。GitHub の列を持たない。`factory` と分けるのは、衝突の解消を並べる条件と、人の依頼への替え方に、数えないため
 * - `finding`: ファクトリーが作った PR への、ファクトリーのレビューの指摘(`review_finding`)。GitHub の列を持たない
 * - `delegated`: 利用者が判断を任せたエージェントが、MCP の入口から頼んだ(`delegated`、`delegated_conflict`)。GitHub の列を持たない
 *
 * 出どころごとの扱いは、出どころでまとめず、呼び出しごとの問い(下の表)で決める。
 */
type EntryOrigin =
  "human" | "github" | "factory" | "ci" | "finding" | "delegated";

const ENTRY_ORIGINS = {
  screen: "human",
  conflict: "human",
  auto_conflict: "factory",
  auto_ci: "ci",
  review_comment: "github",
  review: "github",
  issue_comment: "github",
  review_finding: "finding",
  delegated: "delegated",
  delegated_conflict: "delegated",
} as const satisfies Record<ChangeRequestEntryKind, EntryOrigin>;

/** GitHub のコメントから受け取った、依頼の中身の種別。GitHub の列を必ず持つ。 */
export const GITHUB_ENTRY_KINDS = [
  "review_comment",
  "review",
  "issue_comment",
] as const;

/** GitHub のコメントから受け取った、依頼の中身の種別(`GITHUB_ENTRY_KINDS`)。 */
export type GithubEntryKind = (typeof GITHUB_ENTRY_KINDS)[number];

/**
 * ファクトリーが人に代わって並べた、衝突の解消の依頼の中身の種別。GitHub の列を持たず、人が今頼んだ作業でもない。
 *
 * GitHub のコメントと同じく、自動進行が切れていれば始まらず、ファクトリーが最後に push したコミットの上でだけ始まる。
 * GitHub には、何も書かない。
 */
export const FACTORY_ENTRY_KINDS = ["auto_conflict"] as const;

/**
 * ファクトリーのレビューの指摘から並べた、依頼の中身の種別。
 *
 * 出どころの扱いは、呼び出しごとに決める(下の `ENTRY_QUESTIONS`)。
 * 衝突の解消の依頼(`FACTORY_ENTRY_KINDS`)とは別の出どころとして持つ。同じ「ファクトリーが並べた」でも、頼む前の確かめが違うため。
 */
export const FINDING_ENTRY_KINDS = ["review_finding"] as const;

/** ファクトリーのレビューの指摘から並べた、依頼の中身の種別(`FINDING_ENTRY_KINDS`)。 */
export type FindingEntryKind = (typeof FINDING_ENTRY_KINDS)[number];

/**
 * 依頼の中身の種別が、GitHub のコメントから受け取ったものかを答える。
 *
 * 真なら、GitHub の列を必ず持ち、答えを GitHub に返信する候補になる。
 * 「GitHub のコメントか」の判断は、この関数が決める。「人が今頼んだものでない」で決めない。ほかの出どころもあるため。
 *
 * @param kind 依頼の中身の種別。
 */
export function isGithubEntryKind(
  kind: ChangeRequestEntryKind,
): kind is GithubEntryKind {
  return ENTRY_ORIGINS[kind] === "github";
}

/**
 * 依頼の中身の種別が、ファクトリーのレビューの指摘(`review_finding`)かを答える。
 *
 * @param kind 依頼の中身の種別。
 */
export function isFindingEntryKind(
  kind: ChangeRequestEntryKind,
): kind is FindingEntryKind {
  return ENTRY_ORIGINS[kind] === "finding";
}

/**
 * 依頼の中身の種別が、利用者が判断を任せたエージェントの依頼(`delegated`、`delegated_conflict`)かを答える。
 *
 * エージェントへの文と、画面と CLI の出どころで、人の依頼と言い分けるのに使う。
 *
 * @param kind 依頼の中身の種別。
 */
export function isDelegatedEntryKind(kind: ChangeRequestEntryKind): boolean {
  return ENTRY_ORIGINS[kind] === "delegated";
}

/**
 * 依頼の中身が、利用者が判断を任せたエージェントの依頼だけでできているかを答える。
 *
 * MCP の入口が取り下げられる依頼を決める。人、GitHub、ファクトリーの中身が1件でもあれば、取り下げさせない。
 *
 * @param entries 依頼の中身。中身がなければ false。
 */
export function isDelegatedOnly(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  return (
    entries.length > 0 &&
    entries.every((entry) => isDelegatedEntryKind(entry.kind))
  );
}

/**
 * 依頼の中身を、頼んだ人が見ているとみなせるかを答える。
 *
 * MCP の入口からの中身があるときは、一番後ろのそれより後に、人が今頼んだ中身(`isHumanAsk`)があれば、見ているとみなす。人は、自分が足した時点までの中身しか見ていないためである。
 * MCP の入口からの中身がなければ、人が今頼んだ中身が1件でもあればよい。
 * 実行の前の確かめ(`needsReviewStateCheck`)と、人が衝突の解消を頼んだときの並べ方が、同じ答えを使う。別々に決めると、頼めたのに、始めるときに断られる依頼ができるためである。
 *
 * @param entries 依頼の中身。並んだ順。
 */
export function isSeenByAsker(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  const lastDelegated = entries.findLastIndex(({ kind }) =>
    isDelegatedEntryKind(kind),
  );
  return someEntryAnswers("isHumanAsk", entries.slice(lastDelegated + 1));
}

/**
 * 修正の実行で、利用者が判断を任せたエージェントの修正依頼が、承認した守る条件を変えられるかを答える。
 *
 * 守る条件は、要件と設計の承認で決まる。その承認を任せているときだけ、任せたエージェントの文(`delegated`)で変えられる。
 * 衝突の解消の依頼は、決まった文なので、条件を変えない。
 *
 * @param entries 依頼の中身。
 * @param documentApprovalDelegated 要件と設計の承認を、MCP の入口に任せているか。
 */
export function delegatedMayChangeConditions(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
  documentApprovalDelegated: boolean,
): boolean {
  return (
    documentApprovalDelegated &&
    entries.some((entry) => entry.kind === "delegated")
  );
}

/**
 * 依頼の中身が、レビューの指摘だけでできているかを答える。
 *
 * 設定の「指摘の自動修正」を切ったときと、ラベルを外したときに、始めない依頼を決める。人が今頼んだ中身(`screen`、`conflict`)や GitHub のコメントと並んだ依頼は、指摘だけではないので、人の規則に従う。
 *
 * @param entries 依頼の中身。中身がなければ false。
 */
export function isFindingOnly(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  return (
    entries.length > 0 &&
    entries.every((entry) => isFindingEntryKind(entry.kind))
  );
}

/**
 * 依頼の中身の種別が、ファクトリーが並べた、落ちた CI の修正(`auto_ci`)かを答える。
 *
 * @param kind 依頼の中身の種別。
 */
export function isCiEntryKind(kind: ChangeRequestEntryKind): kind is "auto_ci" {
  return ENTRY_ORIGINS[kind] === "ci";
}

/**
 * 依頼の中身が、ファクトリーが並べた、落ちた CI の修正(`auto_ci`)だけでできているかを答える。
 *
 * @param entries 依頼の中身。中身がなければ false。
 */
export function isAutoCiOnly(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  return (
    entries.length > 0 && entries.every((entry) => isCiEntryKind(entry.kind))
  );
}

/**
 * 依頼が、レビューの指摘の扱いが決まるまで始まらず、指摘に差し替えてよいものかを答える(`yieldsToFindings`)。
 *
 * ファクトリーが並べた衝突の解消か、落ちた CI の修正だけの依頼が当たる。人が今頼んだ中身や GitHub のコメントと並んだ依頼は当たらない。
 *
 * @param entries 依頼の中身。中身がなければ false。
 */
export function yieldsToReview(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  return entries.length > 0 && everyEntryAnswers("yieldsToFindings", entries);
}

/**
 * 渡すレビューの指摘を、並んでいる依頼にどう置くか。
 *
 * - `replace`: 依頼の中身を、指摘に差し替える
 * - `append`: 依頼の末尾に、指摘を足す
 * - `wait`: 指摘を足さず、依頼が始まるか取り下げられるまで待つ
 */
export type FindingPlacement = "replace" | "append" | "wait";

/**
 * 渡すレビューの指摘を、並んでいる依頼にどう置くかを決める。
 *
 * 指摘を渡す書き込み(`ReviewHandoffStore.handOff`)と、次に起きることの答え(`request-outlook.ts`)が、どちらもこの関数を使う。
 * ファクトリーが並べた衝突の解消か、落ちた CI の修正だけの依頼は、指摘の扱いが決まるまで始まらない(`isHeldByReview`)。待つと、互いに待ち続けるので、中身を差し替える。落としてよい。衝突か CI の失敗が残れば、修正の後に、また並べる。
 * ほかは、指摘だけの依頼にだけ、足す。人の中身や、GitHub のコメントと並べると、設定と PR の状態を見る確かめが、指摘だけの依頼のものと食い違う。
 *
 * @param entries 並んでいる依頼の中身。中身がなければ `append`。
 */
export function findingPlacementOf(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): FindingPlacement {
  if (yieldsToReview(entries)) return "replace";
  return entries.every((entry) => isFindingEntryKind(entry.kind))
    ? "append"
    : "wait";
}

/**
 * 種別ごとの扱いを決める、呼び出しごとの問いの表。
 *
 * 出どころでまとめた判断(「人か、そうでないか」)を使い回さず、問いごとに、すべての種別の答えを決める。
 * `Record` の型が、種別を足したときに、すべての問いに答えを足すことを求める。
 * 問いと、使う場所と、答えは次のとおりである。`finding` は `review_finding`、`factory` は `auto_conflict`、`ci` は `auto_ci`、`GitHub` は3つのコメントの種別、`human` は `screen` と `conflict`、`delegated` は MCP からの2つの種別である。
 *
 * | 問い | 使う場所 | human | GitHub | factory | ci | finding | delegated |
 * | --- | --- | --- | --- | --- | --- | --- | --- |
 * | `startsWithoutAutoRun` 自動進行と使用率によらず始まるか | `start-conditions.ts` の `queuedRequestWillStart`、`start-next-work-item.ts` の `revisionCandidates`、`request-conflict-resolution.ts` の並んでいる依頼の確かめ、`pull-request-waits.ts` の `requestWaitOf`、`finding-fix-progress.ts` の `queuedState` | はい | いいえ | いいえ | いいえ | いいえ | はい |
 * | `isQueuedByFactory` ファクトリーが並べたもので、人の依頼ではないか | `start-next-work-item.ts` の履歴の主体、`get-factory.ts` の答えだけの実行の知らせ、`run-work-item-revise.ts` の `isFactoryOnlyRequest` | いいえ | いいえ | はい | はい | はい | いいえ |
 * | `skipsHeadCheck` 準備で、先頭がファクトリーの最後の push と同じかを確かめずに進むか | `run-work-item-revise.ts` の `rejectUntrustedHead` | はい | いいえ | いいえ | いいえ | いいえ | はい |
 * | `isHumanAsk` 人が今頼んだ中身か | `run-work-item-revise.ts` の `needsReviewStateCheck`(承認と自動マージの確かめを外すかを決める。下の「混ざった依頼の扱い」)、`request-conflict-resolution.ts` の並んでいる依頼の確かめ | はい | いいえ | いいえ | いいえ | いいえ | いいえ |
 * | `needsReviewCheck` 人が確かめていなければ、承認済みか自動マージのある PR に載せないか | `run-work-item-revise.ts` の `needsReviewStateCheck` | いいえ | いいえ | はい | いいえ(CI の修正だけの依頼は別に見る) | はい | はい |
 * | `resetsAutomatedStreak` GitHub のコメントだけの実行の連なりを切るか | `comment-intake.ts` の `automatedStreak` と `judgeCommentIntake`、`sqlite-change-request-repository.ts` の `hasHumanEntry` | はい | いいえ | いいえ | いいえ | いいえ | いいえ |
 * | `countsTowardAutomatedStreak` その連なりに数えるか | 同上(`countsTowardStreak`) | いいえ(連なりを切る) | はい | はい | はい | いいえ(数えず、切らない) | はい |
 * | `isCountedAsHumanRequest` 主な指標で、人の修正依頼に数えるか | `sqlite-metrics-source.ts` の `humanChangeRequestCounts` | はい | はい | いいえ | いいえ | いいえ(別に数える) | はい |
 * | `isCarriedOver` 失敗か中止の実行の依頼から、次の依頼へ持ち越すか | `carried-entries.ts` の `carriedEntries`(`carriedEntriesOf`) | いいえ | はい | いいえ | いいえ | はい(出どころごと) | いいえ |
 * | `isSkippedForCarryOver` 持ち越しの元を探すとき、この中身だけの依頼を飛ばすか | `carried-entries.ts`、`sqlite-change-request-repository.ts` の `skippedForCarryOver` | いいえ | いいえ | はい | はい | いいえ | いいえ |
 * | `isHandedToReview` PR のレビューに、元の依頼の一部として渡すか | `origin-request.ts` の `humanRequestsOf` | `screen` ははい、`conflict` はいいえ(決まった文なので) | はい | いいえ | いいえ | いいえ | `delegated` ははい、`delegated_conflict` はいいえ |
 * | `isAskedByPerson` 衝突した PR でも、人はもう頼み終えているとして、始まるのを待つ間は人の出番から外すか | `pull-request-waits.ts` の `factoryWaitOf`(一覧の区切りと「あなたの番」) | はい | はい | いいえ | いいえ | いいえ | はい |
 * | `yieldsToFindings` レビューの指摘の扱いが決まるまで始まらず、指摘に差し替えてよいか | `findingPlacementOf`、`review-resolution-hold.ts`、`conflict-review-wait.ts`(`yieldsToReview`) | いいえ | いいえ | はい | はい | いいえ | いいえ |
 * | `keepsPullRequestOpen` 並んでいる間は、任せたエージェントに PR を閉じさせないか(閉じると依頼が取り下げられる) | `close-work-item-pull-request.ts` の `droppedRequestRefusal` | はい | はい | いいえ | いいえ | いいえ | いいえ |
 *
 * 混ざった依頼の扱い:
 * - 人が今頼んだ中身が1件でもあれば、依頼は人が頼んだ実行として扱う。自動進行によらず始まり、先頭の確かめも掛けない。指摘が混ざっていても同じである
 * - MCP からの依頼(`delegated`、`delegated_conflict`)は、自動進行によらず始まり、先頭の確かめも掛けない。承認済みか自動マージのある PR には載せない
 * - ただし、依頼の一番後ろの MCP からの中身より後に、人が今頼んだ中身があれば、その確かめを外す。人は、自分が足した時点までの中身しか見ていないためである
 * - 人が今頼んだ中身と並んだ指摘は、レビューした版から先頭が動いていても落とさない。実行の指示で、その指摘を直さずに `decline` にさせる(答えの番号が、中身の並びに頼るため)
 * - 指摘は、並んでいる指摘だけの依頼があれば、その末尾に足す(`ReviewHandoffStore.handOff`)。ファクトリーが並べた衝突の解消か CI の修正だけの依頼があれば、その中身を指摘に差し替える。ほかの依頼があれば、待つ。決める関数は `findingPlacementOf` である
 * - `auto_ci` は、失敗した先頭から PR が動いていれば、ほかの中身と並んでいるときは、それだけを直さずに `decline` にさせる。それだけの依頼なら、実行を始めない
 * - 指摘は、失敗した実行から、次の依頼に持ち越す(`carriedEntriesOf`)。出どころ(`review_finding_handoffs`)も、持ち越した中身に写す
 */
const ENTRY_QUESTIONS = {
  startsWithoutAutoRun: {
    screen: true,
    conflict: true,
    auto_conflict: false,
    auto_ci: false,
    review_comment: false,
    review: false,
    issue_comment: false,
    review_finding: false,
    delegated: true,
    delegated_conflict: true,
  },
  isQueuedByFactory: {
    screen: false,
    conflict: false,
    auto_conflict: true,
    auto_ci: true,
    review_comment: false,
    review: false,
    issue_comment: false,
    review_finding: true,
    delegated: false,
    delegated_conflict: false,
  },
  skipsHeadCheck: {
    screen: true,
    conflict: true,
    auto_conflict: false,
    auto_ci: false,
    review_comment: false,
    review: false,
    issue_comment: false,
    review_finding: false,
    delegated: true,
    delegated_conflict: true,
  },
  isHumanAsk: {
    screen: true,
    conflict: true,
    auto_conflict: false,
    auto_ci: false,
    review_comment: false,
    review: false,
    issue_comment: false,
    review_finding: false,
    delegated: false,
    delegated_conflict: false,
  },
  needsReviewCheck: {
    screen: false,
    conflict: false,
    auto_conflict: true,
    auto_ci: false,
    review_comment: false,
    review: false,
    issue_comment: false,
    review_finding: true,
    delegated: true,
    delegated_conflict: true,
  },
  resetsAutomatedStreak: {
    screen: true,
    conflict: true,
    auto_conflict: false,
    auto_ci: false,
    review_comment: false,
    review: false,
    issue_comment: false,
    review_finding: false,
    delegated: false,
    delegated_conflict: false,
  },
  countsTowardAutomatedStreak: {
    screen: false,
    conflict: false,
    auto_conflict: true,
    auto_ci: true,
    review_comment: true,
    review: true,
    issue_comment: true,
    review_finding: false,
    delegated: true,
    delegated_conflict: true,
  },
  isCountedAsHumanRequest: {
    screen: true,
    conflict: true,
    auto_conflict: false,
    auto_ci: false,
    review_comment: true,
    review: true,
    issue_comment: true,
    review_finding: false,
    delegated: true,
    delegated_conflict: true,
  },
  isCarriedOver: {
    screen: false,
    conflict: false,
    auto_conflict: false,
    auto_ci: false,
    review_comment: true,
    review: true,
    issue_comment: true,
    review_finding: true,
    delegated: false,
    delegated_conflict: false,
  },
  isSkippedForCarryOver: {
    screen: false,
    conflict: false,
    auto_conflict: true,
    auto_ci: true,
    review_comment: false,
    review: false,
    issue_comment: false,
    review_finding: false,
    delegated: false,
    delegated_conflict: false,
  },
  isHandedToReview: {
    screen: true,
    conflict: false,
    auto_conflict: false,
    auto_ci: false,
    review_comment: true,
    review: true,
    issue_comment: true,
    review_finding: false,
    delegated: true,
    delegated_conflict: false,
  },
  isAskedByPerson: {
    screen: true,
    conflict: true,
    auto_conflict: false,
    auto_ci: false,
    review_comment: true,
    review: true,
    issue_comment: true,
    review_finding: false,
    delegated: true,
    delegated_conflict: true,
  },
  yieldsToFindings: {
    screen: false,
    conflict: false,
    auto_conflict: true,
    auto_ci: true,
    review_comment: false,
    review: false,
    issue_comment: false,
    review_finding: false,
    delegated: false,
    delegated_conflict: false,
  },
  keepsPullRequestOpen: {
    screen: true,
    conflict: true,
    auto_conflict: false,
    auto_ci: false,
    review_comment: true,
    review: true,
    issue_comment: true,
    review_finding: false,
    delegated: false,
    delegated_conflict: false,
  },
} as const satisfies Record<string, Record<ChangeRequestEntryKind, boolean>>;

/** 依頼の中身の種別についての、呼び出しごとの問いの名前。 */
export type EntryQuestion = keyof typeof ENTRY_QUESTIONS;

/**
 * 依頼の中身の種別が、問いに「はい」と答えるかを返す。
 *
 * 呼ぶ側は、問いの名前を渡す。出どころでまとめた判断は、使わない(`ENTRY_QUESTIONS` の表)。
 *
 * @param question 問い。
 * @param kind 依頼の中身の種別。
 */
export function answersEntryQuestion(
  question: EntryQuestion,
  kind: ChangeRequestEntryKind,
): boolean {
  return ENTRY_QUESTIONS[question][kind];
}

/**
 * 問いに「はい」と答える種別の並びを返す。保存先が、種別で行を絞る条件に使う。
 *
 * @param question 問い。
 */
export function entryKindsAnswering(
  question: EntryQuestion,
): readonly ChangeRequestEntryKind[] {
  return CHANGE_REQUEST_ENTRY_KINDS.filter((kind) =>
    answersEntryQuestion(question, kind),
  );
}

/**
 * 依頼の中身のうち、問いに「はい」と答える中身が1件でもあるかを返す。
 *
 * @param question 問い。
 * @param entries 依頼の中身。
 */
export function someEntryAnswers(
  question: EntryQuestion,
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  return entries.some((entry) => answersEntryQuestion(question, entry.kind));
}

/**
 * 依頼の中身のすべてが、問いに「はい」と答えるかを返す。中身がなければ、「はい」と答える(すべての条件を満たす)。
 *
 * @param question 問い。
 * @param entries 依頼の中身。
 */
export function everyEntryAnswers(
  question: EntryQuestion,
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  return entries.every((entry) => answersEntryQuestion(question, entry.kind));
}

/** 衝突の解消の依頼の、中身の種別。人が頼んだもの(`conflict`)、ファクトリーが並べたもの(`auto_conflict`)、MCP から頼んだもの(`delegated_conflict`)がある。 */
export const CONFLICT_ENTRY_KINDS = [
  "conflict",
  "auto_conflict",
  "delegated_conflict",
] as const;

/**
 * 依頼の中身の種別が、衝突の解消の依頼かを答える。
 *
 * 「衝突の解消の依頼か」の判断は、この関数が決める。種別を `conflict` と比べて決めない。
 *
 * @param kind 依頼の中身の種別。
 */
export function isConflictEntryKind(kind: ChangeRequestEntryKind): boolean {
  return isOneOf(CONFLICT_ENTRY_KINDS, kind);
}

/**
 * 依頼の中身が、衝突の解消の依頼を含むかを答える。
 *
 * 「衝突の解消を頼んだか」の判断は、この関数が決める。種別を `conflict` と比べて決めない。
 * 画面の同じ判断(`src/shared/pull-request-conflict-text.ts` の `asksToResolveConflict`)は、サーバーの型を使えないので、別に持つ。
 * 2つが同じ答えを返すことは、画面の側のテストが確かめる。
 *
 * @param entries 依頼の中身。
 */
export function asksToResolveConflict(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  return entries.some((entry) => isConflictEntryKind(entry.kind));
}

/**
 * 依頼の中身が、衝突の解消の依頼だけでできているかを答える。
 *
 * ほかの中身(質問や直し)がなければ、取り込まなかったとき、エージェントを起こす用がない。
 *
 * @param entries 依頼の中身。
 * @returns 中身がなければ false。
 */
export function asksOnlyToResolveConflict(
  entries: readonly { readonly kind: ChangeRequestEntryKind }[],
): boolean {
  return (
    entries.length > 0 &&
    entries.every((entry) => isConflictEntryKind(entry.kind))
  );
}

/**
 * 衝突の解消を頼むときに、並んでいる依頼のうち、頼んだ中身に替える種別を返す。
 *
 * 人が頼むときは、ファクトリーが並べたものと、MCP から頼んだものを替える。人が頼んだ依頼にして、承認と自動マージの確かめを外すためである。
 * MCP の入口から頼むときは、ファクトリーが並べたものだけを替える。
 *
 * @param kind 頼む中身の種別。
 */
export function conflictKindsReplacedBy(
  kind: "conflict" | "delegated_conflict",
): readonly ChangeRequestEntryKind[] {
  return kind === "conflict"
    ? ["auto_conflict", "delegated_conflict"]
    : FACTORY_ENTRY_KINDS;
}

/** 衝突の解消の依頼(`conflict`)の中身の文。人が書かず、いつも同じ文である。 */
export const CONFLICT_ENTRY_BODY =
  "PR と既定のブランチの衝突を解消してください。";

/** ファクトリーが並べた衝突の解消の依頼(`auto_conflict`)の中身の文。いつも同じ文である。 */
export const AUTO_CONFLICT_ENTRY_BODY =
  "PR と既定のブランチの衝突を解消してください。（ファクトリーが自動で並べた依頼です）";

/** ファクトリーが並べた、落ちた CI の修正の依頼(`auto_ci`)の中身の文。いつも同じ文である。CI のログの文は入れない。 */
export const AUTO_CI_ENTRY_BODY =
  "PR の失敗した CI を直してください。（ファクトリーが自動で並べた依頼です）";

/**
 * 衝突の解消の依頼の中身に、衝突がもうなかったときに返す答えの文。
 *
 * 手元で衝突がなく、GitHub の値が古いだけだとみなしたときに書く。エージェントの文は使わない。
 */
export const CONFLICT_GONE_REPLY_BODY =
  "PR は既定のブランチと衝突していませんでした。";

/**
 * 衝突の解消の依頼の中身に、GitHub の判断が、読み直しの上限までに決まらなかったときに返す答えの文。
 *
 * 手元で衝突なしに取り込めたことだけが確かなので、衝突していなかったとは言わない。ほかの依頼のコミットは push することがあるので、push しないのは取り込みだけと書く。エージェントの文は使わない。
 */
export const CONFLICT_UNCONFIRMED_REPLY_BODY =
  "手元では、既定のブランチを衝突なしに取り込めました。GitHub がまだ衝突していると判断しているかは、確認できませんでした。そのため、取り込みのコミットは push していません。";

/**
 * 衝突の解消の依頼の中身に、衝突なしに取り込めた既定のブランチを push した後に返す答えの文。
 *
 * 手元の git は衝突なしに取り込めるのに、GitHub が衝突していると判断し続けるときに書く。push したと言うので、push が通る前には書かない。エージェントの文は使わない。
 */
export const CLEAN_MERGE_REPLY_BODY =
  "既定のブランチを取り込み、マージのコミットを PR に push しました。手元では衝突なしに取り込めましたが、GitHub は衝突していると判断していました。";

/**
 * 衝突の解消の依頼の中身に、落ちた CI の修正のために取り込んだ既定のブランチを push した後に返す答えの文。
 *
 * CI の修正のための取り込みは、GitHub の判断を確かめずに行うので、`CLEAN_MERGE_REPLY_BODY` と違い、GitHub の判断には触れない。push が通る前には書かない。
 */
export const CLEAN_MERGE_FOR_CI_REPLY_BODY =
  "既定のブランチを取り込み、マージのコミットを PR に push しました。手元では、衝突なしに取り込めました。";

/**
 * ほかの依頼と並んだ、落ちた CI の修正を、ファクトリーが見送らせると決めたときに、先に保存する答えの文。
 *
 * エージェントが答えを書けば、その答えに替わる。見送る理由(`CiDeclineReason`)のどれにも当たる文にする。
 */
export const CI_FIX_DECLINED_REPLY_BODY =
  "修正を始めるときに、CI の失敗を直してよい状態だと確認できなかったため、CI の修正は見送りました。";

export const CHANGE_REQUEST_REPLY_KINDS = ["fix", "answer", "decline"] as const;

/**
 * 修正の実行が、依頼の中身1件に返す答えの種別。
 *
 * - `fix`: 直した。何を直したかを書く
 * - `answer`: 質問に答えた。直す必要はない
 * - `decline`: 直さない。理由を書く
 *
 * `change_request_entries.reply_kind` は CHECK を付けず、この値で決める。
 */
export type ChangeRequestReplyKind =
  (typeof CHANGE_REQUEST_REPLY_KINDS)[number];

/**
 * 値が `ChangeRequestReplyKind` かを答える。DB の種別の列は検査しないので、読み戻すときに使う。
 *
 * @param value DB から読んだ文字列。
 */
export function isChangeRequestReplyKind(
  value: string,
): value is ChangeRequestReplyKind {
  return isOneOf(CHANGE_REQUEST_REPLY_KINDS, value);
}

/** GitHub のコメントの本文を、エージェントに渡す長さの上限(コードポイントの数)。超えた分は、先頭だけを渡す。 */
export const ENTRY_BODY_PROMPT_MAX_LENGTH = 4000;

/** GitHub のコメントの差分の断片を、エージェントに渡す長さの上限(コードポイントの数)。コメントを付けた行は末尾にあるので、超えた分は、末尾だけを渡す。 */
export const DIFF_HUNK_PROMPT_MAX_LENGTH = 2000;

/** 答えの文の長さの上限(UTF-16 の単位の数)。エージェントの出力なので、保存の前にここで切る代わりに、超えた答えは決まった形でないものとして扱う。GitHub のコメントの上限(65,536字)に、枠と返信先の行を足しても収まり、1件が合計の上限(`REPLIES_TOTAL_MAX_LENGTH`)の3分の1までに収まる値にする。 */
export const REPLY_BODY_MAX_LENGTH = 10_000;

/** すべての中身への答えの文の長さの合計の上限(UTF-16 の単位の数)。依頼は最大50件の中身を持つので、1件ずつの上限だけでは、答えが大きくなりすぎる。超えた答えは、決まった形でないものとして扱う。 */
export const REPLIES_TOTAL_MAX_LENGTH = 30_000;

/**
 * 修正の実行が返す、更新した PR の本文の長さの上限(UTF-16 の単位の数)。超えた本文は使わず、本文の文は前のまま残す。
 * 秘密の値の走査が、1つの文を 64 KiB までしか走査できず、超えると走査できなかったものとして実行を失敗にする。
 * 日本語は1文字が UTF-8 で3バイトなので、文字数の上限は、64 KiB を 3 で割った値に、見張りの行の余白を引いた値にする。
 * GitHub の本文の上限(65,536字)は、ファクトリーの記録を足しても収まる。
 */
export const PR_BODY_MAX_LENGTH = 20_000;

/** 答えの形に沿った結果を、2回聞いても得られなかったとき、直した依頼の中身に書く文。 */
export const FALLBACK_FIX_REPLY_BODY =
  "この依頼に沿って PR に修正を追加しました。変更はコミットで確認できます。";

/**
 * 答えを書く起動が、実行の上限に達したとき、依頼の中身に書く文を作る。
 *
 * エージェントが答えたように読ませないため、答えを書けなかったことと、達した上限だけを書き、依頼に応えたとは書かない。
 *
 * @param limit 達した上限。
 */
export function limitedReplyBody(limit: RunLimit): string {
  return `実行が${RUN_LIMIT_LABELS[limit]}の上限に達したため、この依頼への返事を書けませんでした。依頼に応えているかは、PR のコミットで確認してください。`;
}

/** 書けなかった返事(`isUnwrittenReply`)の、頼みの文での呼び方。種別の `fix` の「直した」の代わりに書く。 */
export const UNWRITTEN_REPLY_NAME = "上限に達して書けなかった";

/**
 * 上限に達して、ファクトリーが代わりに置いた返事(`limitedReplyBody`)かを答える。
 *
 * 種別は `fix` だが、直したとは誰も答えていない。直したものとして扱う所は、種別だけでなく、これも見る。
 * 保存した文そのものを印にするので、`limitedReplyBody` の文を変えると、前に保存した返事を見分けられなくなる。
 *
 * @param reply 保存した返事。文は、書き換える前のもの。
 */
export function isUnwrittenReply(
  reply: Pick<ChangeRequestReply, "kind" | "body">,
): boolean {
  return (
    reply.kind === "fix" &&
    RUN_LIMITS.some((limit) => reply.body === limitedReplyBody(limit))
  );
}

/**
 * 返事が、直したと言っているか。種別が `fix` でも、書けなかった返事(`isUnwrittenReply`)は、言っていない。
 *
 * @param reply 保存した返事。
 */
export function saysFixed(
  reply: Pick<ChangeRequestReply, "kind" | "body">,
): boolean {
  return reply.kind === "fix" && !isUnwrittenReply(reply);
}

/**
 * 修正の実行が、依頼の中身1件に返した答え。画面と CLI に平文で出す。
 *
 * エージェントの出力なので、Markdown としても、リンクとしても読まない。
 */
export type ChangeRequestReply = {
  readonly kind: ChangeRequestReplyKind;
  readonly body: string;
  /** 答えを書いた時刻。 */
  readonly repliedAt: Date;
};

/**
 * 依頼の中身が GitHub のコメントのときの、コメントの出どころ。
 *
 * コメントの位置(`path` から `commitOid` まで)は、レビューのコメントだけが持つ。ほかの種別では null である。
 */
export type GithubEntryOrigin = {
  /** コメントの ID(GraphQL のノードの ID)。 */
  readonly nodeId: string;
  /** コメントの整数の ID。REST の API で返信するときに使う。 */
  readonly databaseId: number;
  /** コメントが属するレビューのスレッドの ID。 */
  readonly threadNodeId: string | null;
  readonly path: string | null;
  /** コメントを付けた、今の差分の行。差分が変わって、行がなくなったコメントは null。 */
  readonly line: number | null;
  /** コメントを付けた時点の行。 */
  readonly originalLine: number | null;
  /** 複数行のコメントの先頭の行。 */
  readonly startLine: number | null;
  /** コメントを付けた差分の断片。リポジトリの文なので、エージェントには区切りに入れて渡す。 */
  readonly diffHunk: string | null;
  /** コメントを付けたコミット。 */
  readonly commitOid: string | null;
  /** 差分が変わって、コメントの行が古くなったか。 */
  readonly outdated: boolean;
  /**
   * ほかの人が書いたコメントのあるスレッドへの返信か。
   * 真のとき、エージェントには、前のコメントを渡さないことと、場所をスレッドを始めた人が選んだことを、区切りの外で伝える。
   */
  readonly inForeignThread: boolean;
  /** コメントを書いた時刻。 */
  readonly commentedAt: Date;
};

/**
 * GitHub のコメントを付けた場所を、`ファイル:行` の形にする。
 *
 * 複数行のコメントは `ファイル:先頭の行-末尾の行` にする。差分が変わって行がなくなったコメントは、付けたときの行を使う。
 * ファイルを持たないコメント(会話のコメントとレビューの本文)には、場所がない。
 * エージェントへの文と、画面と CLI の出どころの行が、この1つの関数の結果を使う。
 *
 * @param github コメントの位置。
 * @returns 場所。ファイルがなければ undefined。行がなければ、ファイルだけ。
 */
export function entryLocation(
  github: Pick<
    GithubEntryOrigin,
    "path" | "line" | "originalLine" | "startLine"
  >,
): string | undefined {
  if (github.path === null) return undefined;
  const end = github.line ?? github.originalLine;
  if (end === null) return github.path;
  const start = github.startLine;
  return start === null || start === end
    ? `${github.path}:${end}`
    : `${github.path}:${start}-${end}`;
}

/**
 * 依頼の中身がレビューの指摘のときの、指摘の出どころ。
 *
 * 本文は、中身の `body` にある。ここには、レビューのタスクを消した後も、依頼が読めるように、指摘の写しを持つ。
 */
export type FindingEntryOrigin = {
  /** 指摘が書かれたレビューの実行の ID。レビューのタスクを完全に消した後は null。 */
  readonly reviewRunId: string | null;
  /** レビュー報告の中での指摘の位置。0 から数える。 */
  readonly index: number;
  /** レビューした PR の先頭のコミット。修正の実行の準備が、先頭と照らす。 */
  readonly reviewedHeadSha: string;
  readonly label: FindingLabel;
  /** `must` の指摘の、確かめた深さ。記録がなければ null。 */
  readonly depth: FindingDepth | null;
  /** 指摘するファイルのパス。PR 全体への指摘は null。 */
  readonly path: string | null;
  /** 指摘する行。ファイル全体と PR 全体への指摘は null。 */
  readonly line: number | null;
  readonly title: string;
};

/**
 * レビューの指摘の場所を、`ファイル:行` の形にする。
 *
 * @param finding 指摘の出どころ。
 * @returns 場所。パスがなければ(PR 全体への指摘)undefined。行がなければ、ファイルだけ。
 */
export function findingLocation(
  finding: Pick<FindingEntryOrigin, "path" | "line">,
): string | undefined {
  if (finding.path === null) return undefined;
  return finding.line === null
    ? finding.path
    : `${finding.path}:${finding.line}`;
}

/** 依頼の中身が、落ちた CI の修正のときの出どころ。 */
export type CiEntryOrigin = {
  /** CI が落ちた、PR の先頭のコミット。修正の実行の準備が、先頭と照らす。 */
  readonly headSha: string;
  /** 原因が、取り込み先の新しい変更との組み合わせか(`ci-repair.ts` の `base_combination`)。真なら、修正の実行が、既定のブランチを取り込んでから直す。 */
  readonly baseCombination: boolean;
};

/**
 * 既定のブランチを取り込んでから直す、落ちた CI の修正が、依頼の中身にあるかを答える。
 *
 * CI が落ちたコミットから先頭が動いていれば、その修正は見送らせるので、当たらない。
 *
 * @param entries 依頼の中身。
 * @param head 取り込む前の、PR のブランチの先頭。
 */
export function needsBaseForCi(
  entries: readonly Pick<ChangeRequestEntry, "kind" | "ci">[],
  head: string,
): boolean {
  return entries.some(
    ({ kind, ci }) =>
      isCiEntryKind(kind) &&
      ci?.baseCombination === true &&
      ci.headSha === head,
  );
}

/** 人が頼んだことの1件。依頼は、1つ以上の中身を並び順に持つ。 */
export type ChangeRequestEntry = {
  readonly id: string;
  readonly kind: ChangeRequestEntryKind;
  /** 人が書いた文。画面で打った文は、前後の空白を除いてある。レビューの指摘は、指摘の本文。 */
  readonly body: string;
  /** GitHub のコメントの出どころ。GitHub のコメント(`isGithubEntryKind`)は必ず持ち、ほかの種別は null である。 */
  readonly github: GithubEntryOrigin | null;
  /** レビューの指摘の出どころ。レビューの指摘(`isFindingEntryKind`)は必ず持ち、ほかの種別は持たないか null である。 */
  readonly finding?: FindingEntryOrigin | null;
  /** 落ちた CI の修正の出どころ。`auto_ci` だけが持つ。CI の失敗の記録が消えていれば null で、ほかの種別は持たないか null である。 */
  readonly ci?: CiEntryOrigin | null;
  /** 修正の実行が返した答え。返すまでは null。 */
  readonly reply: ChangeRequestReply | null;
};

/** 依頼を出すときに決まる中身。答えは、実行が返すまで持たない。 */
export type NewChangeRequestEntry = Omit<ChangeRequestEntry, "reply">;

/** レビューの指摘から作る、依頼の中身。出どころを必ず持つ。 */
export type NewFindingEntry = NewChangeRequestEntry & {
  readonly kind: "review_finding";
  readonly github: null;
  readonly finding: FindingEntryOrigin;
};

/** GitHub のコメントから作る、依頼の中身。出どころを必ず持つ。 */
export type NewGithubEntry = NewChangeRequestEntry & {
  readonly github: GithubEntryOrigin;
};

/**
 * コミットを足さなかった修正の実行が、成功で終われるときの、タスクを確認待ちへ戻す理由。
 *
 * - `request_answered`: すべての中身に、質問への答え(`answer`)を返した
 * - `request_declined`: 直さないと決めた中身(`decline`)があり、直した(`fix`)中身はない
 *
 * 頼まれていない衝突の解消も載せた実行は、解消を push しても、依頼への答えだけで終えたものとして、同じに決める。
 */
export type NoCommitEnding = "request_answered" | "request_declined";

/**
 * コミットを足さなかった修正の実行が、成功で終われるかを、答えの種別から決める。
 *
 * 直した(`fix`)と答えた中身が1つでもあれば、コミットがないのは食い違いなので、終われない。
 * 答えが1つもないときも、終われない。
 *
 * @param kinds 依頼の中身ごとの、答えの種別。
 * @returns 終われるときの理由。終われなければ undefined。
 */
export function judgeNoCommitEnding(
  kinds: readonly ChangeRequestReplyKind[],
): NoCommitEnding | undefined {
  if (kinds.length === 0 || kinds.includes("fix")) return undefined;
  return kinds.includes("decline") ? "request_declined" : "request_answered";
}

/** 確認待ちの PR に出した修正依頼。 */
export type ChangeRequest = {
  readonly id: string;
  readonly workItemId: string;
  /** PR を作った実行。 */
  readonly originRunId: string;
  /** 依頼の中身。並び順に、1つ以上。 */
  readonly entries: readonly ChangeRequestEntry[];
  readonly requestedAt: Date;
  /** 依頼で始めた実行。始めるまでは null。 */
  readonly runId: string | null;
  /** 取り下げた時刻。取り下げていなければ null。 */
  readonly withdrawnAt: Date | null;
};

/**
 * 画面で打つ依頼の内容が決まりに合うかを確かめる。
 *
 * 前後の空白を除いた文が、空でなく、説明と同じ上限(`DESCRIPTION_MAX_LENGTH`)に収まることを求める。
 * 上限は、書記素の数で数える。
 *
 * @param content 人が書いた依頼の内容。
 * @returns 決まりに合えば前後の空白を除いた内容を、合わなければ理由を返す。
 */
export function validateChangeRequestContent(content: string): Result<string> {
  const trimmed = content.trim();
  const length = countGraphemes(trimmed);
  if (length === 0) {
    return { ok: false, errors: [{ field: "content", code: "required" }] };
  }
  if (length > DESCRIPTION_MAX_LENGTH) {
    return {
      ok: false,
      errors: [
        { field: "content", code: "too_long", max: DESCRIPTION_MAX_LENGTH },
      ],
    };
  }
  return { ok: true, value: trimmed };
}

/**
 * 依頼を受けられない理由。名前は、API の 409 の `reason` と同じである。
 *
 * - `not_change_requestable`: 確認待ちでない
 * - `setup_not_change_requestable`: 初期設定のタスクである
 * - `change_request_full`: 並んでいる依頼の中身が、上限の数に達している
 */
export type ChangeRequestRefusal =
  | "not_change_requestable"
  | "setup_not_change_requestable"
  | "change_request_full";

/**
 * タスクが、修正依頼を受けられるかを答える。
 *
 * 依頼の回数の上限は置かない。人か、利用者が判断を任せたエージェントが、毎回自分で頼むため。
 * 1つの依頼が持てる中身の数の上限は、別にある(`REQUEST_ENTRIES_MAX`)。この関数は見ない。
 * 実行を始めていない依頼があっても、受ける。その依頼の末尾に、中身を足す。
 *
 * @param item タスクの状態と種別。
 * @returns 受けられれば成功を、受けられなければ理由を返す。理由は、確認待ちか、種別の順に見る。
 */
export function judgeChangeRequest(item: {
  readonly status: WorkItemStatus;
  readonly kind: WorkItemKind;
}):
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: ChangeRequestRefusal } {
  if (item.status !== "in_review") {
    return { ok: false, reason: "not_change_requestable" };
  }
  switch (flowOf(item.kind)) {
    case "setup":
      return { ok: false, reason: "setup_not_change_requestable" };
    // 調査とレビューは、確認待ちにならないので、上の状態の確かめで断っている。ここに来るタスクはない。
    case "investigation":
    case "review":
      return { ok: false, reason: "not_change_requestable" };
    case "implementation":
      return { ok: true };
  }
}
