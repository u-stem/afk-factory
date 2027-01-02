/**
 * MCP の入口が、判断を待つもの(確認待ちの結果、答えていない入力待ち、元の Issue の変化)を読むときの形を作る。
 *
 * 待っているかは、画面と同じ値(タスクの詳細の `confirmRunId`、`inputRequest`、`issue.changes`)で決める。
 * 返す欄は、結果の形(`waitingResult`)に並べたものだけである。文は、画面で読む人に見える分だけを返し、指紋も、その中身から作る。
 */
import type { z } from "zod";

import type { WorkItemDetail } from "@/server/application/get-work-item";
import type { ListedRun } from "@/server/application/list-runs";
import { flowOf } from "@/server/domain/work-item";
import {
  type DeepReadonly,
  inputContent,
  resultContent,
  type waitingResult,
} from "@/server/presentation/mcp-results";
import { visibleTextsOf } from "@/server/presentation/mcp-unseen-text";

/** 判断を待つもの。 */
export type McpWaitingResult = DeepReadonly<z.input<typeof waitingResult>>;

type Result = McpWaitingResult["result"];

// 確認を待つ結果の中身。指紋は、結果の形で解いた JSON から作る。返す欄と、指紋の元を、1つにするためである。
function resultOf(item: WorkItemDetail, runs: readonly ListedRun[]): Result {
  const run = runs.find(({ id }) => id === item.confirmRunId);
  if (run === undefined) return null;
  const content = { runId: run.id, ...kindOf(item, run) };
  return sealed(resultContent.parse(visibleTextsOf(content)));
}

/**
 * 読んだ版の指紋を添える。呼んだ側が、読まずに確認や回答や書き込みをしないよう、指紋を受け取って照らすためである。
 *
 * @param content 返す中身。指紋は、この JSON から作るので、欄の順が決まっている値を渡す。
 * @returns 中身に、指紋(SHA-256 の16進)を足した値。
 */
export function sealed<T extends object>(
  content: T,
): T & { readonly digest: string } {
  const digest = new Bun.CryptoHasher("sha256")
    .update(JSON.stringify(content))
    .digest("hex");
  return { ...content, digest };
}

// 流れごとの、確認を待つもの。実装のタスクが確認できるのは、マージの後の CI に問題があるときだけである。
function kindOf(item: WorkItemDetail, run: ListedRun) {
  const none = {
    investigation: null,
    review: null,
    problem: null,
    prNumber: null,
  };
  switch (flowOf(item.kind)) {
    case "implementation":
      return {
        ...none,
        kind: "post_merge",
        // 実行の ID があるのは、CI が失敗したか、終わらないときだけである(`confirmableRunId`)。
        problem: item.postMerge === "pending" ? "ci_pending" : "ci_failed",
        prNumber: run.prNumber,
      };
    case "review":
      return { ...none, kind: "review", review: run.reviewReport };
    case "investigation":
    case "setup":
      return { ...none, kind: "investigation", investigation: run.report };
  }
}

// 答えていない入力待ち。答えて枠を待つ止まりは、返さない。
function inputOf({
  status,
  inputRequest,
}: WorkItemDetail): McpWaitingResult["input"] {
  if (status !== "awaiting_input" || inputRequest?.state !== "unanswered") {
    return null;
  }
  const content = {
    inputRequestId: inputRequest.id,
    stopKind: inputRequest.stopKind,
    failureKind: inputRequest.failureKind,
    agentMessage: inputRequest.agentMessage,
    agentMessageTruncated: inputRequest.agentMessageTruncated,
    facts: inputRequest.facts,
    factsUnreadable: inputRequest.factsUnreadable,
    askedAt: inputRequest.askedAt.toISOString(),
    completable: inputRequest.completable,
  };
  return sealed(inputContent.parse(visibleTextsOf(content)));
}

// 確認済みにしていない、元の Issue の変化。本文とコメントの文は、ファクトリーが持たない。
function issueChangesOf({
  issue,
}: WorkItemDetail): McpWaitingResult["issueChanges"] {
  const changes = issue?.changes ?? null;
  if (issue === null || changes === null) return null;
  return {
    latestAt: changes.latestAt.toISOString(),
    bodyEditedAt: changes.bodyEditedAt?.toISOString() ?? null,
    newComments: changes.newComments,
    repository: issue.repository,
    number: issue.number,
  };
}

/**
 * タスクの、判断を待つものを返す。
 *
 * @param item タスクの詳細。
 * @param runs タスクの実行。
 * @returns 3つの欄。待っていない欄は null。
 */
export function waitingResultOf(
  item: WorkItemDetail,
  runs: readonly ListedRun[],
): McpWaitingResult {
  return {
    result: resultOf(item, runs),
    input: inputOf(item),
    issueChanges: issueChangesOf(item),
  };
}
