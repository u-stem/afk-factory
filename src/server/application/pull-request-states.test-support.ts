import type {
  PullRequestHost,
  PullRequestStatus,
} from "@/server/application/ports/pull-request-host";

/**
 * 問い合わせた番号のどれにも、同じ状態を答える、偽の `PullRequestHost.states`。
 *
 * @param status 答える状態。呼ぶたびに決めたいときは、状態を返す関数。
 */
export function answerAllWith(
  status: PullRequestStatus | (() => Promise<PullRequestStatus>),
): PullRequestHost["states"] {
  return async (_fullName, numbers) => {
    const answer = typeof status === "function" ? await status() : status;
    return {
      states: new Map(numbers.map((number) => [number, answer])),
      rateLimited: false,
    };
  };
}
