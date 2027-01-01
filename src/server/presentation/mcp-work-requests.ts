/**
 * MCP の入口の、作業の依頼のツール。設定の `mcpWorkRequests` が入の間だけ登録する。
 *
 * 分類と理由は、`docs/development/entries.md` の「出す基準」にある。
 */
import type { CallToolResult, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

import type { AutomatedLimitReached } from "@/server/application/comment-intake-state";
import type { RequestMcpChanges } from "@/server/application/request-changes";
import type { RequestMcpConflictResolution } from "@/server/application/request-conflict-resolution";
import type { RequestMcpAudit } from "@/server/application/request-mcp-audit";
import type { UpdateFactorySettings } from "@/server/application/update-factory-settings";
import type { ApiUseCases } from "@/server/presentation/api-use-cases";
import {
  acknowledged,
  auditAdded,
  autoRunState,
  success,
} from "@/server/presentation/mcp-results";
import {
  failure,
  idInput,
  NOT_FOUND,
  STARTS_WORK,
  STARTS_WORK_EACH_TIME,
  type ToolHost,
  WRITE,
} from "@/server/presentation/mcp-tool-parts";
import { changeRequestBody } from "@/server/presentation/schemas/work-items";

/** 作業の依頼のツールが呼ぶユースケース。 */
export type McpWorkRequestUseCases = Pick<
  ApiUseCases,
  "withdrawChangeRequest" | "requestRereview"
> & {
  /** 修正依頼と衝突の解消の依頼。画面と CLI と違い、人の依頼を挟まない修正の回数の上限に従う。 */
  readonly requestChanges: RequestMcpChanges;
  readonly requestConflictResolution: RequestMcpConflictResolution;
  /** 要件と設計の承認を、この入口に任せるか(設定の `mcpDocumentApproval`)。要求ごとに読む。 */
  readonly documentApprovalDelegated: () => boolean;
  /** 監査の依頼。画面と CLI と違い、終わっていない監査の数の上限に従う。 */
  readonly requestAudit: RequestMcpAudit;
  readonly startAutoRun: () => ReturnType<UpdateFactorySettings>;
  /** 作業の依頼を、この入口に任せるか(設定の `mcpWorkRequests`)。要求ごとに読む。 */
  readonly workRequestsDelegated: () => boolean;
};

// 承認済みの PR への依頼がどうなるかを、依頼するツールの説明に足す。
const UNSAFE_PULL_REQUEST =
  "On a pull request that is approved or set to merge by itself, the run fails before the agent starts (review_state_unsafe), unless the user added to the request after what came over this entry. Adding to a waiting request can get the whole request refused this way, with what the user or GitHub had put in it.";

// 回数の上限の断りと、利用者に伝えることを、依頼するツールの説明に足す。
const OVER_LIMIT =
  "Fails with reason automated_revision_limit and limit when that many fixes ran in a row on the pull request without a request of the user: do not retry, tell the user, who can still ask on the screen.";

// 要件と設計の承認を任せていない間に、修正依頼の説明に足す。
const KEPT_CONDITIONS =
  " While the user approves requirements and designs themself, content cannot change a condition that they approved.";

// 知らない欄のある入力は、断る。欄の名前を間違えた文を、黙って落とさないため。
const itemInput = z.strictObject(idInput.shape);

const changesInput = z.strictObject({
  ...idInput.shape,
  content: changeRequestBody.shape.content.describe(
    "What to change, in your own words.",
  ),
});

/**
 * 作業の依頼のツールを登録する。
 *
 * @param server 登録する先。
 * @param useCases ツールが呼ぶユースケース。
 * @param host 呼び出しの扱い。
 */
export function registerWorkRequestTools(
  server: McpServer,
  useCases: McpWorkRequestUseCases,
  host: ToolHost,
): void {
  registerChangeTools(server, useCases, host);
  registerLaterTools(server, useCases, host);
  registerAutoRunTool(server, useCases, host);
}

function requestChanges(
  useCases: McpWorkRequestUseCases,
  { acknowledge }: ToolHost,
  id: string,
  content: string,
): CallToolResult {
  const result = useCases.requestChanges(id, { content, entry: "mcp" });
  if (!result.ok && result.reason === "invalid") {
    return failure({ errors: result.errors });
  }
  if (!result.ok && result.reason === "automated_revision_limit") {
    return overLimit(result);
  }
  return acknowledge(id, result);
}

function resolveConflict(
  useCases: McpWorkRequestUseCases,
  { acknowledge }: ToolHost,
  id: string,
): CallToolResult {
  const result = useCases.requestConflictResolution(id, "mcp");
  if (!result.ok && result.reason === "automated_revision_limit") {
    return overLimit(result);
  }
  return acknowledge(id, result);
}

function overLimit({ reason, limit }: AutomatedLimitReached): CallToolResult {
  return failure({ error: "Conflict", reason, limit });
}

// 確認待ちの PR への依頼の3つ。
function registerChangeTools(
  server: McpServer,
  useCases: McpWorkRequestUseCases,
  host: ToolHost,
): void {
  const { respond, withItem, acknowledge } = host;
  const keptConditions = useCases.documentApprovalDelegated()
    ? ""
    : KEPT_CONDITIONS;

  server.registerTool(
    "request_changes",
    {
      title: "Request changes to a pull request",
      description: `Ask the factory to change the pull request of a work item that is in review. Read the pull request on GitHub first (get_work_item gives the URL in its runs). content is handed to the agent that fixes it, as the request of an agent that the user lets decide: state your own judgement in your own words, and do not copy sentences of the pull request or of its comments into it.${keptConditions} The fix starts without auto-run and costs money. ${UNSAFE_PULL_REQUEST} ${OVER_LIMIT} Calling it again with the same content while the request has not started adds nothing. Fails with reason not_change_requestable when the item is not in review, setup_not_change_requestable for a setup item and change_request_full when the waiting request is full; an empty or too long content fails with errors on content.`,
      inputSchema: changesInput,
      outputSchema: acknowledged,
      annotations: STARTS_WORK_EACH_TIME,
    },
    ({ id, content }) =>
      respond(() =>
        withItem(id, (itemId) =>
          requestChanges(useCases, host, itemId, content),
        ),
      ),
  );

  server.registerTool(
    "withdraw_change_request",
    {
      title: "Withdraw a change request",
      description:
        "Withdraw the change request of a work item that has not started yet. Only a request made of nothing but what came over this entry can be withdrawn: one that holds anything from the user, from GitHub or from the factory stays. Fails with reason not_withdrawable then, and when no request waits. Withdrawing a conflict resolution also keeps the factory from queuing one by itself until its next push.",
      inputSchema: itemInput,
      outputSchema: acknowledged,
      annotations: WRITE,
    },
    ({ id }) =>
      respond(() =>
        withItem(id, (itemId) =>
          acknowledge(itemId, useCases.withdrawChangeRequest(itemId, "mcp")),
        ),
      ),
  );

  server.registerTool(
    "resolve_conflict",
    {
      title: "Ask to resolve the conflict of a pull request",
      description: `Ask the factory to resolve the conflict between the default branch and the pull request of a work item in review (pullRequestConflicting of get_work_item). The run starts without auto-run and costs money. ${UNSAFE_PULL_REQUEST} ${OVER_LIMIT} Calling it again while a resolution waits succeeds. Fails with reason not_conflicting when the pull request does not conflict, not_change_requestable when the item is not in review, setup_not_change_requestable for a setup item and change_request_full when the waiting request is full.`,
      inputSchema: itemInput,
      outputSchema: acknowledged,
      annotations: STARTS_WORK,
    },
    ({ id }) =>
      respond(() =>
        withItem(id, (itemId) => resolveConflict(useCases, host, itemId)),
      ),
  );
}

// GitHub を読めなかったときは、状態の食い違いではなく、何も変えていないので、呼び直せる形にする。
async function requestRereview(
  useCases: McpWorkRequestUseCases,
  { acknowledge }: ToolHost,
  id: string,
): Promise<CallToolResult> {
  const result = await useCases.requestRereview(id);
  if (result.ok) return acknowledge(id, result);
  if (result.reason === "read_failed") {
    return failure({
      error: "Service Unavailable",
      reason: result.reason,
      retryable: true,
    });
  }
  return acknowledge(id, { ok: false, reason: result.reason });
}

function requestAudit(
  useCases: McpWorkRequestUseCases,
  { conflict }: ToolHost,
  id: string,
): CallToolResult {
  const result = useCases.requestAudit(id);
  if (result.ok) return success(auditAdded, result.item);
  if (result.reason === "not_found") return failure(NOT_FOUND);
  if (result.reason === "too_many_open_audits") {
    return failure({
      error: "Conflict",
      reason: result.reason,
      limit: result.limit,
    });
  }
  return conflict(id, result.reason);
}

// 終わった作業への依頼の2つ。
function registerLaterTools(
  server: McpServer,
  useCases: McpWorkRequestUseCases,
  host: ToolHost,
): void {
  const { respond, withItem } = host;

  server.registerTool(
    "request_rereview",
    {
      title: "Ask for the re-review that was skipped",
      description:
        "Ask for the re-review that the factory skipped after a small fix (rereviewRequestable of get_work_item). It reads GitHub, can take several seconds, and costs money. Fails with reason not_rereviewable, rereview_settings_off, pull_request_not_open, head_moved, pull_request_approved, auto_merge_enabled, label_missing, label_not_yours or label_unverified. With reason read_failed, GitHub could not be read and nothing changed: call it again later.",
      inputSchema: itemInput,
      outputSchema: acknowledged,
      annotations: STARTS_WORK,
    },
    ({ id }) =>
      respond(() =>
        withItem(id, (itemId) => requestRereview(useCases, host, itemId)),
      ),
  );

  server.registerTool(
    "request_audit",
    {
      title: "Ask for an audit of a merged pull request",
      description:
        "Ask for an audit of the merged pull request of a done work item (auditRequestable of get_work_item). It adds an investigation item that looks at the pull request, and returns its id and number; the audit costs money when it runs, which needs auto-run. Fails with reason not_auditable, already_audited, repository_not_registered, records_unreadable, or too_many_open_audits with limit when that many audits are not finished yet.",
      inputSchema: itemInput,
      outputSchema: auditAdded,
      annotations: STARTS_WORK,
    },
    ({ id }) =>
      respond(() =>
        withItem(id, (itemId) => requestAudit(useCases, host, itemId)),
      ),
  );
}

function registerAutoRunTool(
  server: McpServer,
  useCases: McpWorkRequestUseCases,
  { respond }: ToolHost,
): void {
  server.registerTool(
    "start_auto_run",
    {
      title: "Start auto-run",
      description:
        "Turn auto-run on, so that the factory starts queued items and spends the user's usage. The user may have turned it off on purpose: call it only when the user asked you to run the factory, or to undo your own stop_auto_run. Calling it while it is on succeeds.",
      outputSchema: autoRunState,
      annotations: STARTS_WORK,
    },
    () =>
      respond(() => {
        const result = useCases.startAutoRun();
        if (!result.ok) return failure({ errors: result.errors });
        return success(autoRunState, { autoRun: result.value.autoRun });
      }),
  );
}
