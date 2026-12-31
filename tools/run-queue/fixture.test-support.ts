// `queue.medium.test.ts` と `heavy-run.medium.test.ts` が、別のプロセスとして起動する見本。
// 順番待ちに入り、鍵を取れたら `entered` を出して、引数のミリ秒だけ持つ。
// 2つ目の引数に `check` を渡すと、検査の列に並ぶ。
// 鍵の置き場は、環境変数 `AFKTORY_RUN_QUEUE_DIR` で渡される。

import { enterHeavyRun } from "./heavy-run";

const holdMs = Number(Bun.argv[2] ?? "60000");

const lease = await enterHeavyRun({
  label: "fixture",
  pollMs: 20,
  ...(Bun.argv[3] === "check" ? { lane: "check" as const } : {}),
});
console.log("entered");
await Bun.sleep(holdMs);
lease.release();
