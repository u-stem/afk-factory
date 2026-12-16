import { z } from "zod";

import type {
  PullRequestMergeable,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";

// `gh pr view --json state,mergeable,baseRefName,headRefOid,reviewDecision,autoMergeRequest,mergeCommit` の出力と、GraphQL の `PullRequest` の同じ名前の欄は、同じ形である。
// `state` は `OPEN`、`MERGED`、`CLOSED` のどれか。
// `mergeable` と `baseRefName` と `headRefOid` と `reviewDecision` と `autoMergeRequest` は、開いている PR のときだけ読む。`mergeCommit` は、マージ済みのときだけ読む。
// マージ済みと閉じ済みの読み取りを、`null` や文字列でない値で巻き込まないよう、型を決めずに受ける。
const stateSchema = z.object({
  state: z.enum(["OPEN", "MERGED", "CLOSED"]),
  mergeable: z.unknown().optional(),
  baseRefName: z.unknown().optional(),
  headRefOid: z.unknown().optional(),
  reviewDecision: z.unknown().optional(),
  autoMergeRequest: z.unknown().optional(),
  mergeCommit: z.unknown().optional(),
});

// マージのコミットの SHA の形。コミットの識別子は 40 桁か 64 桁の16進数である。
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

// マージ済みの PR のマージのコミットの SHA。gh は `{"oid": "<SHA>"}` で出す。
// なし、null、オブジェクトでない、`oid` が SHA の形でない、のどれかなら、読めないもの(undefined)として扱う。
function mergeCommitShaOf(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("oid" in value)) {
    return undefined;
  }
  const { oid } = value;
  return typeof oid === "string" && COMMIT_SHA.test(oid) ? oid : undefined;
}

// 開いている PR の `mergeable`。
// 文字列でないか、知らない語か、なければ、衝突の有無が分からないものとして扱う。
function mergeableOf(value: unknown): PullRequestMergeable {
  if (value === "MERGEABLE") return "mergeable";
  return value === "CONFLICTING" ? "conflicting" : "unknown";
}

// 開いている PR の取り込み先のブランチの名前。文字列でないか、空か、なければ、分からないもの(null)として扱う。
function baseRefNameOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

// 開いている PR の先頭のコミット。文字列でないか、空か、なければ、分からないもの(null)として扱う。
function headShaOf(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

// 開いている PR が、承認済みか。
// gh は、レビューが要らないか、まだないときの判定を、空の文字列で出す。`CHANGES_REQUESTED` と `REVIEW_REQUIRED` と合わせて、承認でないものとして読む。
// 文字列でないか、ほかの語(GitHub が後から足すものを含む)か、なければ、読めないもの(null)として扱う。承認でないとは言えないため。
function approvedOf(value: unknown): boolean | null {
  if (value === "APPROVED") return true;
  return value === "" ||
    value === "CHANGES_REQUESTED" ||
    value === "REVIEW_REQUIRED"
    ? false
    : null;
}

// 開いている PR に、自動マージが設定されているか。gh は、設定がなければ null を、あればオブジェクトを出す。
// なければ、配列か、ほかの型なら、読めないもの(null)として扱う。設定がないとは言えないため。
function autoMergeOf(value: unknown): boolean | null {
  if (value === null) return false;
  return typeof value === "object" && !Array.isArray(value) ? true : null;
}

/**
 * `gh pr view --json ...` の出力か、GraphQL の `PullRequest` の1件を、プルリクエストの状態に読む。
 *
 * 状態が読めれば、ほかの値の有無や型に関わらず答える。
 * 開いている PR の `mergeable` が読めなければ `unknown` に、ほかの値が読めなければ null にする(開いていることは確かなため)。
 *
 * @param value JSON として読んだ値。
 * @returns 状態。状態の語が読めなければ undefined。
 */
export function statusOf(value: unknown): PullRequestStatus | undefined {
  const parsed = stateSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const {
    state,
    mergeable,
    baseRefName,
    headRefOid,
    reviewDecision,
    autoMergeRequest,
    mergeCommit,
  } = parsed.data;
  if (state === "MERGED") {
    const mergeCommitSha = mergeCommitShaOf(mergeCommit);
    return mergeCommitSha === undefined
      ? { state: "merged" }
      : { state: "merged", mergeCommitSha };
  }
  if (state === "CLOSED") return { state: "closed" };
  return {
    state: "open",
    mergeable: mergeableOf(mergeable),
    baseRefName: baseRefNameOf(baseRefName),
    headSha: headShaOf(headRefOid),
    approved: approvedOf(reviewDecision),
    autoMerge: autoMergeOf(autoMergeRequest),
  };
}
