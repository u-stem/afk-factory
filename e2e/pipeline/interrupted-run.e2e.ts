/**
 * S2: 実行の途中で、サーバーを止めて起こし直す。
 *
 * 眠る偽の claude(`acme/store-admin` は止められるまで待つ)を動かし、その途中でサーバーを止める。
 * 守るのは、次の3つである。
 * - SIGTERM: サーバーが、エージェントと caffeinate を、プロセスグループごと止めてから終わる
 * - 起こし直し: 途中だった実行が、理由 `factory_stopped` の一時停止になる
 * - SIGKILL: 後片付けをしないで落ちても、次の起動が、残った子のプロセスを止めてから、実行を一時停止にする
 */

import type { IsolatedServer } from "@e2e/isolated-server";
import {
  isAlive,
  sleepingCaffeinatePids,
  sleepingClaudePids,
  waitForExit,
} from "@tools/e2e-support/sleepers";

import { expect, pipelineTest } from "./fixtures";
import {
  addWorkItem,
  patchSettings,
  readItem,
  readRuns,
  registerProduct,
} from "./support";

// 1つのテストに許す時間。サーバーの起動、実行の着手、止めて起こし直すまでを含む。
const TEST_TIMEOUT_MS = 120_000;

const test = pipelineTest({ showcase: false, startsWork: true });
test.describe.configure({ timeout: TEST_TIMEOUT_MS });

// 眠る偽の claude が、動いている間だけ待つ。エージェントが起動し、caffeinate が眠るまでを含む。
const RUNNING_MS = 60_000;

/**
 * 眠るタスクを1つ足し、エージェントと caffeinate が眠るまで進める。
 *
 * 自動進行は、眠った後に切る。止めて起こし直した実行を、サーバーが自分で再開しないため。
 *
 * @returns タスクの ID と、眠っている偽物の pid。
 */
async function startSleepingRun(factory: IsolatedServer) {
  // 着手を促すのは、自動進行を入れたときと、リポジトリの登録である。タスクの追加は促さない。
  // 追加がその回に間に合わなければ、15秒ごとの回で着手する。
  await patchSettings(factory.url, { autoRun: true });
  const productId = await registerProduct(factory.url, "Interrupted", [
    "acme/store-admin",
  ]);
  const id = await addWorkItem(factory.url, {
    title: "Add the returns list to the admin screen",
    kind: "feature",
    description: "List the returns, newest first.",
    productId,
    repository: "acme/store-admin",
  });
  await expect
    .poll(
      async () => ({
        item: (await readItem(factory.url, id)).status,
        claude: sleepingClaudePids(factory.fakes).length,
        caffeinate: sleepingCaffeinatePids(factory.fakes).length,
      }),
      { timeout: RUNNING_MS },
    )
    .toEqual({ item: "running", claude: 1, caffeinate: 1 });
  await patchSettings(factory.url, { autoRun: false });
  return {
    id,
    claude: sleepingClaudePids(factory.fakes),
    caffeinate: sleepingCaffeinatePids(factory.fakes),
  };
}

/** タスクの、いちばん新しい実行が、サーバーの停止で一時停止になるのを待つ。 */
async function expectPausedByStop(factory: IsolatedServer, id: string) {
  await expect
    .poll(async () => {
      const [latest] = await readRuns(factory.url, id);
      return {
        item: (await readItem(factory.url, id)).status,
        result: latest?.result,
        pauseReason: latest?.pauseReason,
      };
    })
    .toEqual({
      item: "paused",
      result: "paused",
      pauseReason: "factory_stopped",
    });
}

test("stopping the server stops the agent and its caffeinate, and the run is paused when it starts again", async ({
  factory,
}) => {
  const { id, claude, caffeinate } = await startSleepingRun(factory);

  await factory.stopProcess("SIGTERM");

  // サーバーが終わったときには、子はもう止まっている。
  expect(await waitForExit([...claude, ...caffeinate])).toEqual([]);

  await factory.startProcess();

  await expectPausedByStop(factory, id);
});

test("a server killed without cleaning up leaves its children, and the next start stops them before it pauses the run", async ({
  factory,
}) => {
  const { id, claude, caffeinate } = await startSleepingRun(factory);

  await factory.stopProcess("SIGKILL");

  // 落ちたサーバーは後片付けをしない。子は、別のプロセスグループで、生きたまま残る。
  expect([...claude, ...caffeinate].filter(isAlive)).toHaveLength(2);

  await factory.startProcess();

  expect(await waitForExit([...claude, ...caffeinate])).toEqual([]);
  await expectPausedByStop(factory, id);
});
