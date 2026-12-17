// `queue.medium.test.ts` と `heavy-run.medium.test.ts` が、別のプロセスとして起動する見本。
// 順番待ちに入り、鍵を取れたら `entered` を出して、引数のミリ秒だけ持つ。
// 鍵の置き場は、環境変数 `AFK_FACTORY_RUN_QUEUE_DIR` で渡される。

import { enterHeavyRun } from "./heavy-run";

const holdMs = Number(Bun.argv[2] ?? "60000");

const lease = await enterHeavyRun({ label: "fixture", pollMs: 20 });
console.log("entered");
await Bun.sleep(holdMs);
lease.release();
