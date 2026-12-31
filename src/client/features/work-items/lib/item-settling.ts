import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";

/**
 * 止まってから、最後の文の要点を待つ時間(ミリ秒)。
 *
 * サーバーは止まった直後に作り始め、1件に2分までかける(サーバーの `BRIEF_LIMITS`)。過ぎても届かなければ、作れなかったとみなす。
 */
const BRIEF_WAIT_MS = 2.5 * 60 * 1000;

/**
 * 開いているタスクが、人が何もしなくても、すぐ変わるか。画面が、短い間隔で読み直すかを決めるのに使う。
 *
 * マージの後に残った元の Issue を閉じている途中か、止まったばかりで、最後の文の要点を待っているときである。
 *
 * @param item 開いているタスク。
 * @param now 今の時刻。UTC のミリ秒。
 */
export function settlesSoon(
  {
    issueLeftover,
    inputRequest,
  }: {
    readonly issueLeftover: Pick<
      NonNullable<WorkItemDetail["issueLeftover"]>,
      "state"
    > | null;
    readonly inputRequest: Pick<
      NonNullable<WorkItemDetail["inputRequest"]>,
      "state" | "brief" | "agentMessage" | "askedAt"
    > | null;
  },
  now: number,
): boolean {
  return (
    issueLeftover?.state === "closing" ||
    (inputRequest?.state === "unanswered" &&
      inputRequest.brief === null &&
      inputRequest.agentMessage !== null &&
      now - Date.parse(inputRequest.askedAt) < BRIEF_WAIT_MS)
  );
}
