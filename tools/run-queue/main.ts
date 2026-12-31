/**
 * 重いコマンドを1つ、検査の列の順番を待ってから流す道具。`bun tools/run-queue/main.ts <コマンド> [引数…]` で動かす。
 *
 * 全体の型検査と lint のように、1つで多くのメモリを使うコマンドに使う。
 * 重なると、メモリが足りなくなり、どの実行も何倍も遅くなるためである。
 * `bun run check` の中で起きたときは、鍵を持つ親がいるので、待たずに流す。
 * 仕組みと理由は docs/development/testing.md の「重い実行の順番待ち」にある。
 */

import { enterHeavyRun } from "./heavy-run";

// シグナルで止めたときの、シェルの慣例の終了コード(128 + シグナルの番号)。
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

async function runCommand(command: readonly string[]): Promise<number> {
  const state: {
    received?: (typeof SIGNALS)[number];
    child?: ReturnType<typeof Bun.spawn>;
  } = {};
  // 止められたら、コマンドにも伝える。先に終わると、コマンドが残るため。
  for (const signal of SIGNALS) {
    process.on(signal, () => {
      state.received ??= signal;
      state.child?.kill(signal);
    });
  }
  state.child = Bun.spawn([...command], {
    stdio: ["inherit", "inherit", "inherit"],
    env: process.env,
  });
  // 起動の前に止められていたときのため。
  if (state.received !== undefined) state.child.kill(state.received);
  const exitCode = await state.child.exited;
  return state.received === undefined
    ? exitCode
    : SIGNAL_EXIT_CODES[state.received];
}

const command = process.argv.slice(2);
if (command.length === 0) {
  console.error("Usage: bun tools/run-queue/main.ts <command> [arguments...]");
  process.exit(2);
}

// 鍵は、このプロセスが終わるときに返る。
await enterHeavyRun({ label: command.join(" "), lane: "check" });
process.exit(await runCommand(command));
