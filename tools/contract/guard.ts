// gh の代わりに立つ中継ぎ。契約の確かめでは、アダプターは gh ではなく、これを動かす。
// 読むだけの呼び出し(`rules.ts`)だけを、本物の gh(か偽の gh)に渡し、答えを控える。
// 標準入力は渡さないので、書く本文は、どの道からも届かない。
//
// 使い方: `bun tools/contract/guard.ts <渡す先の gh> <控えのフォルダ> <gh の引数>...`

import { join } from "node:path";

import { collectReadQueries } from "./queries";
import { refusalOf } from "./rules";

/** 断ったときの終了コード。gh が使わない値にする。 */
export const REFUSED_EXIT_CODE = 97;

async function main(): Promise<number> {
  const [target = "", captureDir = "", ...args] = Bun.argv.slice(2);
  const queries = await collectReadQueries();
  const refusal = refusalOf(args, queries.has);
  const file = join(captureDir, `${crypto.randomUUID()}.json`);
  if (refusal !== undefined) {
    await Bun.write(file, JSON.stringify({ args, refusal }));
    console.error(`contract guard: refused: ${refusal}`);
    return REFUSED_EXIT_CODE;
  }
  const child = Bun.spawn([target, ...args], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "inherit",
  });
  const [stdout, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    child.exited,
  ]);
  await Bun.write(file, JSON.stringify({ args, stdout, exitCode }));
  process.stdout.write(stdout);
  return exitCode;
}

if (import.meta.main) process.exitCode = await main();
