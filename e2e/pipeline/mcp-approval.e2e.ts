/**
 * 要件と設計の確認を、MCP の入口から読み、書き直しを頼み、承認して、PR の確認待ちまで進め、できた PR を閉じる。
 *
 * 断る条件と結果の形は、`src/server/presentation/` の `mcp-gate*.small.test.ts` と `mcp-github-writes.small.test.ts` が確かめている。
 * ここで守るのは、本物のサーバーのプロセスで、画面と同じ判断の関数が MCP の入口に渡り、承認した実行が、そのまま進むことである。
 */

import { accessKeyOf } from "@tools/e2e-support/access-key";
import { REQUEST_TIMEOUT_MS } from "@tools/e2e-support/api";
import { z } from "zod";

import { expect, pipelineTest } from "./fixtures";
import {
  addWorkItem,
  patchSettings,
  readItem,
  readRuns,
  registerProduct,
} from "./support";

const test = pipelineTest({ showcase: false, startsWork: true });
test.describe.configure({ timeout: 240_000 });

// 実行がひとつ進むまで待つ時間。
const RUN_MS = 60_000;

const REPOSITORY = "acme/store-web";

const callResult = z.object({
  result: z.object({
    content: z.tuple([z.object({ text: z.string() })]),
    isError: z.boolean().optional(),
  }),
});

const waitingDocument = z.object({
  document: z.enum(["requirements", "design"]),
  runId: z.string(),
  digest: z.string(),
  questionsDigest: z.string().nullable(),
});

const designMockup = z.object({ mockup: z.string() });

// MCP の入口のツールを1つ呼び、結果の文を JSON として読む。断られたら、断りの文をつけて失敗する。
async function callTool(
  url: string,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const response = await fetch(`${url}/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessKeyOf(url)}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: args },
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const { result } = callResult.parse(await response.json());
  const [{ text }] = result.content;
  if (result.isError === true) throw new Error(`${name} refused: ${text}`);
  return JSON.parse(text);
}

test("an agent reads the documents over MCP, sends one back, approves both, and closes the pull request that the run makes", async ({
  factory,
}) => {
  const { url } = factory;
  let id = "";

  // 新しい実行が、文書の確認で止まるまで待ち、待っている文書を MCP の入口から読む。
  const waitFor = async (document: "requirements" | "design", runs: number) => {
    await expect
      .poll(
        async () => {
          const all = await readRuns(url, id);
          return [all.length, all[0]?.result, all[0]?.pauseReason].join(",");
        },
        { timeout: RUN_MS },
      )
      .toBe(`${runs},paused,${document}_review`);
    return waitingDocument.parse(
      await callTool(url, "get_waiting_document", { id }),
    );
  };

  await test.step("the requirements wait, and are approved over MCP", async () => {
    await patchSettings(url, { autoRun: true });
    id = await addWorkItem(url, {
      title: "Show the stock count in the product list",
      kind: "feature",
      description: "Show the stock count next to each product.",
      productId: await registerProduct(url, "Delegated", [REPOSITORY]),
      repository: REPOSITORY,
      pattern: "requirements_design_first",
    });
    const { digest } = await waitFor("requirements", 1);
    expect(await callTool(url, "approve_document", { id, digest })).toEqual(
      expect.objectContaining({ ok: true, approved: "requirements" }),
    );
  });

  await test.step("the design waits, and is sent back over MCP", async () => {
    const { digest } = await waitFor("design", 1);
    await callTool(url, "redo_document", {
      id,
      digest,
      note: "Say how the count is read.",
    });
  });

  await test.step("the design written again is approved over MCP, and the item reaches review", async () => {
    // 偽の claude の要点は、問いを持つ。読んだ版の印を渡さなければ、承認は断られる。
    const { digest, questionsDigest } = await waitFor("design", 2);
    // 偽の claude は、設計に画面のモックアップを添える。読んで、その版の印を渡さなければ、承認は断られる。
    const { mockup } = designMockup.parse(
      await callTool(url, "get_design_mockup", { id }),
    );
    await callTool(url, "approve_document", {
      id,
      digest,
      mockup,
      questionsDigest,
    });
    await expect
      .poll(async () => (await readItem(url, id)).status, { timeout: RUN_MS })
      .toBe("in_review");
  });

  await test.step("the runs keep that the approvals came from MCP", async () => {
    const [second, first] = await readRuns(url, id);
    expect([
      first?.requirements?.approvedEntry,
      second?.design?.approvedEntry,
    ]).toEqual(["mcp", "mcp"]);
  });

  await test.step("the pull request is closed over MCP, and the item is canceled", async () => {
    const [run] = await readRuns(url, id);
    await callTool(url, "close_pull_request", {
      id,
      prNumber: run?.prNumber,
      reason: "approach",
      next: "cancel",
    });
    const [closed] = await readRuns(url, id);
    expect([
      (await readItem(url, id)).status,
      closed?.closeReason,
      closed?.closeEntry,
    ]).toEqual(["canceled", "approach", "mcp"]);
  });
});
