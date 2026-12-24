import { checkDependencyUpdates } from "@/server/application/check-dependency-updates";
import type { PullRequestTarget } from "@/server/application/ports/pull-request-intake-store";
import type { ReviewFacts } from "@/server/application/review-facts";
import type { RunFlow } from "@/server/application/run-work-item-flow";
import { collectNameUses } from "@/server/application/run-work-item-name-uses";
import type { DependencyUpdateCheck } from "@/server/domain/dependency-update-facts";
import type { OriginRequest } from "@/server/domain/origin-request";
import type { ReviewChanges } from "@/server/domain/pull-request-review";

// 事実を集めるのに使う、準備か、実行の記録で決まった値。
type Source = {
  readonly location: PullRequestTarget;
  /** 変更の範囲。決められなかったときは null。 */
  readonly changes: ReviewChanges | null;
  readonly headSha: string;
  readonly configSha: string;
  /** npm のレジストリに問い合わせるか。偽なら、手元にあるものから分かることだけを集める。 */
  readonly online: boolean;
};

/**
 * レビューの頼みに足す事実を、種類ごとに集める。
 *
 * 集められない種類があっても、準備は失敗にしない。
 *
 * @param flow 実行の流れ。
 * @param source レビューする PR と、その範囲と、読み方。
 * @returns 種類ごとの事実。当てはまらない種類は null。
 */
export async function collectReviewFacts(
  flow: RunFlow,
  source: Source,
): Promise<ReviewFacts> {
  return {
    dependencyUpdates: await dependencyUpdatesOf(flow, source),
    originRequest: originRequestOf(flow, source),
    nameUses:
      source.changes === null
        ? null
        : await collectNameUses(flow, {
            from: source.changes.base,
            to: source.headSha,
          }),
  };
}

// PR が版を変えた直接の依存の事実を調べる。変更の範囲を決められなかったときは、何が変わったか分からないので null にする。
async function dependencyUpdatesOf(
  { deps, run, stop }: RunFlow,
  { changes, headSha, configSha, online }: Source,
): Promise<DependencyUpdateCheck | null> {
  if (changes === null) return null;
  const result = await checkDependencyUpdates(
    {
      git: deps.git,
      trustedSha: configSha,
      registry: online ? deps.packageRegistry : null,
      ranges: deps.packageRanges,
      parseToml: deps.parseToml,
      parseYaml: deps.parseYaml,
      logError: deps.logError,
    },
    { repository: run.repository, headSha, ...changes },
    // 確かめ全体の期限と、実行を止める合図の、早いほうで打ち切る。
    AbortSignal.any([stop.signal, deps.dependencyDeadline()]),
  );
  stop.check();
  return result;
}

// PR を作った作業項目の、元の依頼を読む。記録の行が読み戻せないときは、ログに残して、依頼なしで頼む。
function originRequestOf(
  { deps, run, item }: RunFlow,
  { location }: Source,
): OriginRequest | null {
  try {
    return deps.readOriginRequest(location, item.id);
  } catch (error) {
    deps.logError(
      `Failed to read the original request of the pull request for review run ${run.id}:`,
      error,
    );
    return null;
  }
}
