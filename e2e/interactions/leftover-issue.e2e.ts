/**
 * マージした後に残った元の Issue の知らせで、「閉じる」と「残す」を選べることを確かめる。
 *
 * - 閉じる: 閉じ終えるまで「閉じている途中」と出て、選ぶボタンが消える。閉じ終えると、操作しなくても、知らせが消える
 * - 残す: Issue には触れず、詳細の知らせと、「終了」のタブの印と行が消える
 *
 * 項目と Issue の状態を変えるので、共有のサーバーは使わず、テストごとに自分のサーバーを起こす(docs/development/e2e.md)。
 * 決まりの SSOT は docs/ui/detail.md の「マージの後に残った元の Issue の知らせ」と、docs/ui/list.md の「終了のタブ」にある。
 */

import { join } from "node:path";

import type { IsolatedServer } from "@e2e/isolated-server";
import { expect, pipelineTest } from "@e2e/pipeline/fixtures";
import { patchSettings, readRecords } from "@e2e/pipeline/support";
import type { Page } from "@playwright/test";
import { writeLeftoverIssues } from "@tools/showcase/leftover-github";
import { LEFTOVER_ISSUE_ITEMS } from "@tools/showcase/seed";

import { livePollingInterval } from "@/client/features/factory/lib/live-polling";
import type { Factory } from "@/shared/api-types";

import { openScreen } from "./screen";

const test = pipelineTest({ showcase: true });

const { issue: ISSUE, repository: REPOSITORY } = LEFTOVER_ISSUE_ITEMS.open;
const NOTICE = "残った元の Issue";
const SECTION = "元の Issue の確認";
const TAB = /^終了/;
const MARK = "元の Issue の確認があります";

function pathOf(factory: IsolatedServer, key: string): string {
  const template = `/items/:${key}/runs`;
  const found = factory.paths.find((path) => path.template === template);
  if (found === undefined) throw new Error(`No showcase path: ${template}`);
  return new URL(found.path, factory.url).href;
}

function closuresOf(factory: IsolatedServer): Promise<unknown[]> {
  return readRecords(join(factory.fakes.ghState, "issue-closures.jsonl"));
}

/**
 * 画面が読むファクトリーの状態から、見本の項目と設定の変更が作る、周期で読み直す理由をなくす。
 *
 * 見本には一時停止と PR の確認待ちの項目と、入の定期の確認があり、そのままでは、Issue を閉じている途中でなくても読み直すため。
 *
 * @returns 画面に渡した状態だけで決まる、読み直しの間隔。渡すたびに足す。null でないものがあれば、理由が残っている。
 */
async function quietFactory(
  page: Page,
): Promise<ReadonlySet<ReturnType<typeof livePollingInterval>>> {
  const intervals = new Set<ReturnType<typeof livePollingInterval>>();
  await page.route(/\/api\/factory$/, async (route) => {
    const response = await route.fetch();
    const factory: Factory = await response.json();
    const { issues, pullRequests } = factory.githubIntake;
    const quiet: Factory = {
      ...factory,
      pausedCount: 0,
      inputQueuedCount: 0,
      inReviewCount: 0,
      configsUnread: false,
      scheduledChecks: "none",
      githubIntake: {
        ...factory.githubIntake,
        issues: { ...issues, reading: false },
        pullRequests: { ...pullRequests, reading: false },
      },
    };
    intervals.add(
      livePollingInterval(quiet, { issueClosing: false, stale: false }),
    );
    await route.fulfill({ response, json: quiet });
  });
  return intervals;
}

test("closing the issue tells that it is on the way, and the notice leaves once it is closed", async ({
  factory,
  page,
}) => {
  const { ghState } = factory.fakes;
  const otherIntervals = await quietFactory(page);
  await openScreen(page, pathOf(factory, "leftover-open"), ISSUE.title);
  const notice = page.getByRole("note", { name: NOTICE });
  await expect(notice).toContainText("エージェントの判断で入れなかった");
  // GitHub で Issue を読めない間は、閉じ終わらない。途中の表示を、閉じ終える前に確かめるため。
  await writeLeftoverIssues(ghState, [ISSUE.id]);

  await notice.getByRole("button", { name: "閉じる" }).click();

  await expect(notice).toContainText("閉じている途中です");
  await expect(notice.getByRole("button")).toHaveCount(0);
  // 押したボタンは消えるので、フォーカスは見出しへ移る。
  await expect(
    page.getByRole("heading", { level: 1, name: ISSUE.title }),
  ).toBeFocused();
  expect(await closuresOf(factory)).toEqual([]);

  // Issue を読めるようにして、サーバーの見張りを起こす。
  await writeLeftoverIssues(ghState);
  await patchSettings(factory.url, { issueIntake: true });
  await expect
    .poll(() => closuresOf(factory), { timeout: 30_000 })
    .toContainEqual({ repository: REPOSITORY, number: ISSUE.number });
  // ほかの読み直す理由はないので、消えるのは、閉じている途中の詳細が、5秒ごとに読み直すためである。
  await expect(notice).toHaveCount(0, { timeout: 20_000 });
  expect([...otherIntervals]).toEqual([null]);
  await expect(
    page.getByRole("heading", { level: 1, name: ISSUE.title }),
  ).toBeVisible();
});

test("the finished tab leads to the issue, and keeping it takes it off the list", async ({
  factory,
  page,
}) => {
  await page.goto(factory.url);
  const tab = page.getByRole("link", { name: TAB });
  await expect(tab).toHaveAccessibleName(new RegExp(MARK));
  await tab.click();
  const section = page.getByRole("region", { name: SECTION });
  await section.getByRole("link", { name: ISSUE.title }).click();

  const notice = page.getByRole("note", { name: NOTICE });
  await notice.getByRole("button", { name: "残す" }).click();

  await expect(notice).toHaveCount(0);
  await expect(
    page.getByRole("heading", { level: 1, name: ISSUE.title }),
  ).toBeFocused();
  await page.goto(new URL("/done", factory.url).href);
  // ほかに残った Issue の行は、消えない。
  await expect(
    section.getByRole("link", {
      name: LEFTOVER_ISSUE_ITEMS.closeFailed.issue.title,
    }),
  ).toBeVisible();
  await expect(section.getByRole("link", { name: ISSUE.title })).toHaveCount(0);
  expect(await closuresOf(factory)).toEqual([]);
});
