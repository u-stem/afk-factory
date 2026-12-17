// `queue.medium.test.ts` が、同じ鍵を取り合うプロセスとして複数起動する見本。
// 引数は、鍵の置き場、記録のファイル、回数。
// 鍵を取るたびに、取った行と返す行を、記録のファイルへ足す。
// 1回の足し書きは短い1行で、プロセスをまたいでも混ざらない。

import { appendFileSync } from "node:fs";

import { acquireLock } from "./queue";

const [dir = "", logFile = "", rounds = "1"] = Bun.argv.slice(2);

for (let round = 0; round < Number(rounds); round += 1) {
  const lease = await acquireLock({
    dir,
    label: "contender",
    cwd: process.cwd(),
    pollMs: 20,
  });
  appendFileSync(logFile, `enter ${process.pid}\n`);
  await Bun.sleep(5);
  appendFileSync(logFile, `leave ${process.pid}\n`);
  lease.release();
}
