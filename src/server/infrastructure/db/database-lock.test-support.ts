/**
 * DB の鍵を、別のプロセスに持たせる、テストの補助。
 *
 * 本物の子のプロセスが、サーバーと同じ鍵を取り、持ち主を書いて、標準入力が閉じるまで持つ。
 * 本番のコードからは import しない。
 */

import { join } from "node:path";

const MODULE_PATH = join(import.meta.dir, "database-lock.ts");

// 鍵を取り、持ち主を書き、標準入力が閉じるまで持つ。取れなければ、`HELD` を出して、終了コード 75 で終わる。
const HOLDER_SCRIPT = `
import { existsSync } from "node:fs";
import { acquireDatabaseLock, writeHolder } from ${JSON.stringify(MODULE_PATH)};
// 合図のファイルができるまで、待つ。2つの子が、同じ瞬間に鍵を取りにいくため。
if (process.env.LOCK_GATE) {
  console.log("WAITING");
  while (!existsSync(process.env.LOCK_GATE)) {}
}
const result = acquireDatabaseLock(globalThis, process.env.LOCK_DB, {
  attempts: process.env.LOCK_ATTEMPTS ? Number(process.env.LOCK_ATTEMPTS) : undefined,
});
if (result.kind === "held") {
  console.log("HELD");
  process.exit(75);
}
writeHolder(result.lock, {
  pid: process.pid,
  startedAt: new Date().toISOString(),
  port: 4321,
  checkout: "/Users/example/repo",
  tag: null,
  commit: null,
});
console.log("READY");
await Bun.stdin.text();
`;

/** 鍵を持たせた子のプロセス。 */
export type LockHolderProcess = Bun.Subprocess<"pipe", "pipe", "pipe">;

/** `spawnLockHolder` のオプション。 */
export type SpawnOptions = {
  /** このファイルができるまで、鍵を取りにいかない。子は、待ち始めたら `WAITING` を出す。 */
  readonly gate?: string;
  /** 取る回数の上限。省くと、サーバーの既定。 */
  readonly attempts?: number;
};

/**
 * 鍵を取りにいく子のプロセスを、起こす。1行目の出力(`READY` か `HELD`)を待たない。
 *
 * @param databasePath 鍵を取る DB の場所。
 * @param options 合図のファイルと、取る回数。
 */
export function spawnLockHolder(
  databasePath: string,
  options: SpawnOptions = {},
): LockHolderProcess {
  return Bun.spawn([process.execPath, "-e", HOLDER_SCRIPT], {
    env: {
      PATH: process.env["PATH"] ?? "",
      LOCK_DB: databasePath,
      ...(options.gate === undefined ? {} : { LOCK_GATE: options.gate }),
      ...(options.attempts === undefined
        ? {}
        : { LOCK_ATTEMPTS: String(options.attempts) }),
    },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
}

/**
 * 子のプロセスの、最初の1行を読む。
 *
 * @param child `spawnLockHolder` が返した子のプロセス。
 * @returns 1行目。`READY` なら鍵を取れており、`HELD` なら取れなかった。
 */
export async function firstLineOf(child: LockHolderProcess): Promise<string> {
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes("\n")) {
    const chunk = await reader.read();
    if (chunk.done) break;
    text += decoder.decode(chunk.value, { stream: true });
  }
  reader.releaseLock();
  return text.trim();
}

/**
 * 鍵を持つ子のプロセスを起こし、鍵を取るのを待つ。
 *
 * @param databasePath 鍵を取る DB の場所。
 */
export async function startLockHolder(
  databasePath: string,
): Promise<LockHolderProcess> {
  const child = spawnLockHolder(databasePath);
  await firstLineOf(child);
  return child;
}
