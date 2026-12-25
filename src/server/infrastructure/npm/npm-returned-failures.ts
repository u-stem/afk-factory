import type { PackageRegistry } from "@/server/application/ports/package-registry";
import type { PackageLookup } from "@/server/domain/added-dependencies";
import type { ReturnedFailure } from "@/server/domain/internal-error";
import type { PackageRecord } from "@/server/domain/package-record";
import type { FailureJudges } from "@/server/infrastructure/counted-port";

// レジストリが「ない」と答えたこと(`missing`)と、名前の形が違うこと(`invalid_name`)は、失敗ではない。
// 呼ぶ側の合図(確かめ全体の期限か、実行を止める合図)で打ち切ったことも、数えない。
function ofReason(
  answer: PackageLookup | PackageRecord,
  signal: AbortSignal,
): ReturnedFailure | undefined {
  if (answer.kind !== "unknown" || signal.aborted) return undefined;
  switch (answer.reason) {
    case "network":
      return "npm_network";
    case "timeout":
      return "npm_timeout";
    case "status":
      return "npm_status";
    case "too_large":
      return "npm_too_large";
    case "unreadable":
      return "npm_unreadable";
    case "invalid_name":
      return undefined;
  }
}

/** npm のレジストリの答えの、失敗の種類の読み方。 */
export const NPM_FAILURE_JUDGES: FailureJudges<PackageRegistry> = {
  lookup: (answer, [, , signal]) => ofReason(answer, signal),
  readRecord: (answer, [, , signal]) => ofReason(answer, signal),
};
