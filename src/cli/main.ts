/**
 * `afkctl` の入口。端末と環境を `runCli` に渡して、終了コードを返すだけにする。
 *
 * 判断は `run.ts` 以下に置き、ここには置かない。テストが読み込まないファイルなので、ここの行は短く保つ。
 * `bin/afkctl` が、リポジトリの Bun でこのファイルを動かす。
 */
import { homedir } from "node:os";
import { join } from "node:path";

import { accessKeyReader, withAccessKey } from "@/cli/access-key";
import type { Io } from "@/cli/context";
import { editInEditor } from "@/cli/editor";
import {
  createLineReader,
  readFileLimited,
  readStreamLimited,
} from "@/cli/input";
import { guardCursor, realClock } from "@/cli/lib/step-host";
import { quietWriter, tolerateOutputErrors } from "@/cli/lib/stream-errors";
import { openUrl } from "@/cli/opener";
import { loopbackNoProxy } from "@/cli/proxy";
import { runCli } from "@/cli/run";
import { createServiceHost } from "@/cli/service/real-host";
import { isGuarded } from "@/cli/service/signal-guard";
import { readVersion } from "@/cli/version";

// ループバックへの通信を、環境のプロキシに通さない。作業項目の内容を、プロキシに渡さないため(`proxy.ts`)。
// `fetch` を呼ぶ前に設定する。
Object.assign(process.env, loopbackNoProxy(process.env));

// `afkctl list | head` のように、読み手が先に閉じても、失敗にしない。
// 端末を閉じた後の書き込みの失敗も、更新の途中で、プロセスを終わらせない。
tolerateOutputErrors(
  { stdout: process.stdout, stderr: process.stderr },
  { guarded: isGuarded, exit: (code) => process.exit(code) },
);

// チェックアウトの一番上。`bin/afkctl` が、リンクをたどって求めた場所で、このファイルは `src/cli/` にある。
const root = join(import.meta.dir, "..", "..");

// 標準入力を1行ずつ読む口。読んだ後は、開いた流れを、終わりに手放す。
const lines = createLineReader(() => Bun.stdin.stream());

// この Mac の中のサーバーへの要求に、アクセスキーを添える。`afkctl` の要求は、すべてこれを通る。
const transport = withAccessKey(
  (input, init) => fetch(input, init),
  accessKeyReader(process.env, homedir()),
);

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
  version: () => readVersion(root, process.env),
  openUrl: (url) =>
    openUrl(url, { platform: process.platform, env: process.env }),
  service: createServiceHost({
    platform: process.platform,
    env: process.env,
    root,
    home: homedir(),
    uid: process.getuid?.(),
    transport,
  }),
  transport,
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
