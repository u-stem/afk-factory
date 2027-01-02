/**
 * 設定の「MCP」のページの「任せる操作」のスイッチを、キーボードで切り替えると、保存されることを確かめる。
 *
 * 設定をサーバーに書くので、共有のサーバーは使わず、このファイルだけ自分のサーバーを起こす(docs/development/e2e.md)。
 * 決まりの SSOT は docs/ui/settings.md の「「MCP」のページ」にある。
 */

import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { apiOf, expectStatus } from "@tools/e2e-support/api";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

async function savedSettings(url: string) {
  const response = await expectStatus(
    apiOf(url).factory.$get(),
    200,
    "GET factory",
  );
  return (await response.json()).settings;
}

test("turning the delegation of approval off by the keyboard saves it", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/mcp`, "設定");
  const approval = page.getByRole("switch", { name: "要件と設計の承認" });
  await expect(approval).toBeChecked();

  await approval.press("Space");

  await expect(approval).not.toBeChecked();
  await expect
    .poll(async () => (await savedSettings(factory.url)).mcpDocumentApproval)
    .toBe(false);
});

test("turning the delegation of answers off by the keyboard saves it", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/mcp`, "設定");
  const answers = page.getByRole("switch", { name: "結果の確認と回答" });
  await expect(answers).toBeChecked();

  await answers.press("Space");

  await expect(answers).not.toBeChecked();
  await expect
    .poll(async () => (await savedSettings(factory.url)).mcpResultAnswers)
    .toBe(false);
});

test("turning the delegation of work requests off by the keyboard saves it", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/mcp`, "設定");
  const requests = page.getByRole("switch", { name: "作業の依頼" });
  await expect(requests).toBeChecked();

  await requests.press("Space");

  await expect(requests).not.toBeChecked();
  await expect
    .poll(async () => (await savedSettings(factory.url)).mcpWorkRequests)
    .toBe(false);
});

test("turning the delegation of GitHub writes off by the keyboard saves it", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/mcp`, "設定");
  const writes = page.getByRole("switch", { name: "GitHub への書き込み" });
  await expect(writes).toBeChecked();

  await writes.press("Space");

  await expect(writes).not.toBeChecked();
  await expect
    .poll(async () => (await savedSettings(factory.url)).mcpGithubWrites)
    .toBe(false);
});

test("turning the delegation of workflow approval on by the keyboard saves it", async ({
  factory,
  page,
}) => {
  await openScreen(page, `${factory.url}/settings/mcp`, "設定");
  const approval = page.getByRole("switch", {
    name: "ワークフローの変更の承認",
  });
  await expect(approval).not.toBeChecked();

  await approval.press("Space");

  await expect(approval).toBeChecked();
  await expect
    .poll(async () => (await savedSettings(factory.url)).mcpWorkflowApproval)
    .toBe(true);
});
