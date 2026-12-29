/**
 * 詳細の知らせの帯の「もう一度レビューする」が、省いた再レビューを1回だけ始めることを確かめる。
 *
 * - ボタンは、直しが軽いので省いて完了にしたタスクにだけ出る。ほかの理由の完了には出ない
 * - PR の先頭が動いていれば、始めずに理由を出す
 * - マウスでもキーボードでも始められ、始めた後は、ボタンが消えて、帯が再レビューの待ちを言う
 *
 * 設定とタスクの状態をサーバーに書くので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * 自動実行は切のままなので、着手待ちに戻ったタスクは、始まらない。
 * 決まりの SSOT は docs/ui/detail.md の「もう一度レビューする」と、docs/factory/pipeline.md の「軽い直しのときの省略」にある。
 */

import type { IsolatedServer } from "@e2e/isolated-server";
import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { patchSettings, readItem } from "@e2e/pipeline/support";
import type { Page } from "@playwright/test";
import { pullRequestsPath } from "@tools/fakes/fake-gh";
import {
  SKIPPED_REREVIEW_PULL_REQUEST,
  SKIPPED_REREVIEW_TITLE,
} from "@tools/showcase/skipped-rereview";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

const LABEL = "もう一度レビューする";
const { repository, ...PULL_REQUEST } = SKIPPED_REREVIEW_PULL_REQUEST;

// 見本の PR を、偽の gh の置き場に、開いた PR として書く。
async function writePullRequest(
  factory: IsolatedServer,
  headSha: string,
): Promise<void> {
  await Bun.write(
    pullRequestsPath(factory.fakes.ghState, repository),
    `${JSON.stringify({ pullRequests: [{ ...PULL_REQUEST, headSha }] })}\n`,
  );
}

function pathOf(factory: IsolatedServer, key: string): string {
  const template = `/items/:${key}/runs`;
  const found = factory.paths.find((path) => path.template === template);
  if (found === undefined) throw new Error(`No showcase path: ${template}`);
  return found.path;
}

// 省いて完了にしたタスクの、状況のタブを開く。タスクの ID を返す。
async function openSkipped(
  factory: IsolatedServer,
  page: Page,
): Promise<string> {
  const path = pathOf(factory, "review-nits-fixed");
  await openScreen(
    page,
    new URL(path, factory.url).href,
    SKIPPED_REREVIEW_TITLE,
  );
  return path.split("/")[2] ?? "";
}

// 再レビューを頼む要求を数える。
function countRequests(page: Page): () => number {
  let count = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname.endsWith("/rereview")
    ) {
      count += 1;
    }
  });
  return () => count;
}

test("a double click on the button starts one re-review and the notice tells the wait", async ({
  factory,
  page,
}) => {
  await writePullRequest(factory, PULL_REQUEST.headSha);
  await patchSettings(factory.url, { pullRequestReview: true });
  const requests = countRequests(page);

  // ほかの理由で完了にしたレビューには、出ない。
  await openScreen(
    page,
    new URL(pathOf(factory, "review-clean"), factory.url).href,
    /のレビュー$/,
  );
  await expect(page.getByRole("note", { name: "完了の理由" })).toBeVisible();
  await expect(page.getByRole("button", { name: LABEL })).toHaveCount(0);

  const id = await openSkipped(factory, page);
  const reason = page.getByRole("note", { name: "完了の理由" });
  await reason.getByRole("button", { name: LABEL }).dblclick();

  await expect(page.getByRole("note", { name: "再レビューの待ち" })).toHaveText(
    /もう一度レビュー/,
  );
  await expect(page.getByRole("button", { name: LABEL })).toHaveCount(0);
  const item = await readItem(factory.url, id);
  expect([item.status, item.rereviewPending, requests()]).toEqual([
    "todo",
    "fix",
    1,
  ]);
});

test("the keyboard is told why a moved pull request is refused, and starts the re-review after it is back", async ({
  factory,
  page,
}) => {
  await writePullRequest(factory, "e".repeat(40));
  await patchSettings(factory.url, { pullRequestReview: true });
  const id = await openSkipped(factory, page);
  const button = page.getByRole("button", { name: LABEL });

  await button.focus();
  await page.keyboard.press("Enter");

  await expect(
    page.getByText(
      "PR の先頭が修正の push したコミットから動いたので再レビューを依頼できません。",
    ),
  ).toBeVisible();
  await expect(button).toBeFocused();
  expect((await readItem(factory.url, id)).status).toBe("done");

  await writePullRequest(factory, PULL_REQUEST.headSha);
  await page.keyboard.press("Enter");

  await expect(
    page.getByRole("note", { name: "再レビューの待ち" }),
  ).toBeVisible();
  // 押したボタンは消えるので、フォーカスは見出しへ移る。
  await expect(
    page.getByRole("heading", { level: 1, name: SKIPPED_REREVIEW_TITLE }),
  ).toBeFocused();
  expect((await readItem(factory.url, id)).status).toBe("todo");
});
