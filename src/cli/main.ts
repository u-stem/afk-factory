/**
 * CLI の入口。端末と環境を `runCli` に渡して、終了コードを返すだけにする。
 *
 * 判断は `run.ts` 以下に置き、ここには置かない。テストが読み込まないファイルなので、ここの行は短く保つ。
 * `bin/afktory` が、リポジトリの Bun でこのファイルを動かす。
 */
import { read } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { createConnections } from "@/cli/connections";
import type { Io } from "@/cli/context";
import { editInEditor, keepText } from "@/cli/editor";
import {
  createLineReader,
  readFileLimited,
  readStreamLimited,
  streamOnDemand,
} from "@/cli/input";
import { guardCursor, realClock } from "@/cli/lib/step-host";
import {
  outlivesReader,
  quietWriter,
  tolerateOutputErrors,
} from "@/cli/lib/stream-errors";
import { openUrl } from "@/cli/opener";
import { loopbackNoProxy } from "@/cli/proxy";
import { runCli } from "@/cli/run";
import { isGuarded } from "@/cli/service/signal-guard";
import { readVersion } from "@/cli/version";

// ループバックへの通信を、環境のプロキシに通さない。タスクの内容を、プロキシに渡さないため(`proxy.ts`)。
// `fetch` を呼ぶ前に設定する。
Object.assign(process.env, loopbackNoProxy(process.env));

// `afktory list | head` のように、読み手が先に閉じても、失敗にしない。
// 端末を閉じた後の書き込みの失敗も、更新の途中で、プロセスを終わらせない。
tolerateOutputErrors(
  { stdout: process.stdout, stderr: process.stderr },
  { guarded: isGuarded, outlivesReader, exit: (code) => process.exit(code) },
);

// チェックアウトの一番上。`bin/afktory` が、リンクをたどって求めた場所で、このファイルは `src/cli/` にある。
const root = join(import.meta.dir, "..", "..");

// 標準入力を1行ずつ読む口。読んだ後は、開いた流れを、終わりに手放す。
// 端末では、先読みをしない。続けて動かすコマンドの入力を、横取りしないため。
const readStdin = promisify(read);
const lines = createLineReader(() =>
  process.stdin.isTTY === true
    ? streamOnDemand(
        async (chunk) =>
          (await readStdin(0, chunk, 0, chunk.length, null)).bytesRead,
      )
    : Bun.stdin.stream(),
);

// サーバーと話す道。アクセスキーは、`createConnections` が添える。
const connections = createConnections({
  platform: process.platform,
  env: process.env,
  root,
  home: homedir(),
  uid: process.getuid?.(),
  transport: (input, init) => fetch(input, init),
});

const io: Io = {
  env: process.env,
  out: quietWriter(process.stdout, isGuarded),
  err: quietWriter(process.stderr, isGuarded),
  outIsTty: process.stdout.isTTY === true,
  errIsTty: process.stderr.isTTY === true,
  inIsTty: process.stdin.isTTY === true,
  // 描くたびに読むので、端末の大きさを変えても、追える。
  get columns() {
    return process.stdout.columns;
  },
  readStdin: (maxBytes) => readStreamLimited(Bun.stdin.stream(), maxBytes),
  readLine: lines.read,
  readFile: readFileLimited,
  edit: (initial, maxBytes) => editInEditor(initial, maxBytes, process.env),
  keepText: (text) => keepText(text, tmpdir()),
  version: () => readVersion(root, process.env),
  openUrl: (url) =>
    openUrl(url, { platform: process.platform, env: process.env }),
  service: connections.service,
  transport: connections.transport,
  now: () => new Date(),
  timeZone: undefined,
  clock: realClock,
  sleep: (ms) => Bun.sleep(ms),
  guard: guardCursor,
};

try {
  process.exitCode = await runCli(Bun.argv.slice(2), io);
} finally {
  await lines.close();
}
