/**
 * `afkctl` の入口。端末と環境を `runCli` に渡して、終了コードを返すだけにする。
 *
 * 判断は `run.ts` 以下に置き、ここには置かない。テストが読み込まないファイルなので、ここの行は短く保つ。
 * `bin/afkctl` が、リポジトリの Bun でこのファイルを動かす。
 */
import type { Io } from "@/cli/context";
import { runCli } from "@/cli/run";

// `afkctl list | head` のように、読み手が先に閉じても、失敗にしない。
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code === "EPIPE") process.exit(0);
  throw error;
});

const io: Io = {
  env: process.env,
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
  outIsTty: process.stdout.isTTY === true,
  errIsTty: process.stderr.isTTY === true,
  inIsTty: process.stdin.isTTY === true,
  columns: process.stdout.columns,
  readStdin: () => Bun.stdin.text(),
  readFile: (path) => Bun.file(path).text(),
  transport: (input, init) => fetch(input, init),
  now: () => new Date(),
  timeZone: undefined,
};

process.exitCode = await runCli(Bun.argv.slice(2), io);
