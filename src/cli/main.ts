/**
 * `afkctl` の入口。端末と環境を `runCli` に渡して、終了コードを返すだけにする。
 *
 * 判断は `run.ts` 以下に置き、ここには置かない。テストが読み込まないファイルなので、ここの行は短く保つ。
 * `bin/afkctl` が、リポジトリの Bun でこのファイルを動かす。
 */
import { homedir } from "node:os";
import { join } from "node:path";

import type { Io } from "@/cli/context";
import { editInEditor } from "@/cli/editor";
import {
  createLineReader,
  readFileLimited,
  readStreamLimited,
} from "@/cli/input";
import { guardCursor, realClock } from "@/cli/lib/step-host";
import { openUrl } from "@/cli/opener";
import { loopbackNoProxy } from "@/cli/proxy";
import { runCli } from "@/cli/run";
import { createServiceHost } from "@/cli/service/real-host";
import { readVersion } from "@/cli/version";

// ループバックへの通信を、環境のプロキシに通さない。作業項目の内容を、プロキシに渡さないため(`proxy.ts`)。
// `fetch` を呼ぶ前に設定する。
Object.assign(process.env, loopbackNoProxy(process.env));

// `afkctl list | head` のように、読み手が先に閉じても、失敗にしない。
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

// チェックアウトの一番上。`bin/afkctl` が、リンクをたどって求めた場所で、このファイルは `src/cli/` にある。
const root = join(import.meta.dir, "..", "..");

// 標準入力を1行ずつ読む口。読んだ後は、開いた流れを、終わりに手放す。
const lines = createLineReader(() => Bun.stdin.stream());

const io: Io = {
  env: process.env,
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  outIsTty: process.stdout.isTTY === true,
  errIsTty: process.stderr.isTTY === true,
  inIsTty: process.stdin.isTTY === true,
  columns: process.stdout.columns,
  readStdin: (maxBytes) => readStreamLimited(Bun.stdin.stream(), maxBytes),
  readLine: lines.read,
  readFile: readFileLimited,
  edit: (initial, maxBytes) => editInEditor(initial, maxBytes, process.env),
  version: () => readVersion(root, process.env),
  openUrl: (url) =>
    openUrl(url, { platform: process.platform, env: process.env }),
  service: createServiceHost({
    platform: process.platform,
    env: process.env,
    root,
    home: homedir(),
    uid: process.getuid?.(),
    transport: (input, init) => fetch(input, init),
  }),
  transport: (input, init) => fetch(input, init),
  now: () => new Date(),
  timeZone: undefined,
  clock: realClock,
  guard: guardCursor,
};

try {
  process.exitCode = await runCli(Bun.argv.slice(2), io);
} finally {
  await lines.close();
}
