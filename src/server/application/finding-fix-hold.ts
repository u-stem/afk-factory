import type { FindingFixHolds } from "@/server/application/finding-fix-holds";
import {
  type ChangeRequest,
  isFindingOnly,
} from "@/server/domain/change-request";
import { findingSwitchReason } from "@/server/domain/finding-fix-eligibility";

/** 指摘を直す設定と、依頼のラベルの確かめ。 */
export type FindingFixSwitches = {
  readonly settings: {
    readonly reviewFindingFix: boolean;
    readonly pullRequestReview: boolean;
  };
  readonly findingHolds: Pick<FindingFixHolds, "labelOf">;
};

/**
 * 並んでいる依頼が、設定とラベルのために始まらない理由を返す。指摘だけの依頼でなければ、設定とラベルでは止まらない。
 *
 * 着手の前に依頼を選ぶ確かめ(`findingSwitchReason`)と、同じ答えである。
 *
 * @param request 並んでいる依頼。
 * @param deps 設定と、依頼のラベルの確かめの記憶。
 * @returns 始まらない理由。始まる設定とラベルなら、指摘だけの依頼でなければ undefined。
 */
export function findingSwitchOf(
  request: ChangeRequest,
  deps: FindingFixSwitches,
): ReturnType<typeof findingSwitchReason> {
  return findingSwitchReason({
    findingFixOn: deps.settings.reviewFindingFix,
    reviewOn: deps.settings.pullRequestReview,
    labelPresent: deps.findingHolds.labelOf(request.id) === "present",
  });
}

/** 指摘だけの依頼が、設定とラベルのために始まらない理由のうち、画面に出すもの。 */
export type FindingHold = "setting_off" | "review_off" | "label_gone";

/**
 * 並んでいる指摘だけの依頼を、始めない理由を返す。画面に出す理由だけを返す。
 *
 * 確かめを待っているだけ(ラベルをまだ確かめていない)ときは、理由を出さない。
 *
 * @param request 並んでいる依頼。
 * @param deps 設定と、依頼のラベルの確かめの記憶。
 * @returns 始めない理由。指摘だけの依頼でないか、確かめを待っているだけか、始めてよいときは null。
 */
export function findingHoldOf(
  request: ChangeRequest,
  deps: FindingFixSwitches,
): FindingHold | null {
  if (!isFindingOnly(request.entries)) return null;
  switch (findingSwitchOf(request, deps)) {
    case "finding_fix_off":
      return "setting_off";
    case "review_off":
      return "review_off";
    case "label_unverified":
      return deps.findingHolds.labelOf(request.id) === "gone"
        ? "label_gone"
        : null;
    case undefined:
      return null;
  }
}
