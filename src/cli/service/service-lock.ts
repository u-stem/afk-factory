import { dirname, join } from "node:path";

import { failure } from "@/cli/errors";
import { toOneLine } from "@/cli/lib/text";
import type { ServiceBackend } from "@/cli/service/backend";
import type { ServiceHost } from "@/cli/service/host";
import { makeLogDir } from "@/cli/service/log-dir";

// サービスの操作の鍵のファイルの名前。サービスのログのフォルダに置く。
const LOCK_NAME = "service.lock";

/** サービスを変える操作の名前。鍵に書く。 */
const SERVICE_OPERATIONS = [
  "install",
  "uninstall",
  "start",
  "stop",
  "restart",
  "update",
] as const;

/** サービスを変える操作の名前。 */
type ServiceOperation = (typeof SERVICE_OPERATIONS)[number];

// 鍵に書いた持ち主。名前は、読めなければ undefined。
type Owner = { readonly pid: number; readonly operation?: string };

// 鍵の本文を読む。1つ目の語が pid、2つ目の語が操作の名前。pid を読めなければ undefined。
function parseOwner(text: string): Owner | undefined {
  const [pidText, name] = text.trim().split(/\s+/);
  const pid = Number(pidText);
  if (!Number.isInteger(pid) || pid <= 0) return undefined;
  const operation = SERVICE_OPERATIONS.find((known) => known === name);
  return operation === undefined ? { pid } : { pid, operation };
}

// 断る文に入れる、持ち主の操作の名前。読めなければ、名前を省く。
function operationText(owner: Owner): string {
  return owner.operation === undefined ? "" : `（${owner.operation}）`;
}

/**
 * サービスの操作の鍵を取って、操作を動かし、終わったら必ず手放す。
 *
 * サービスを変える操作(`install`、`uninstall`、`start`、`stop`、`restart`、`update`)は、すべて同じ鍵を使う。
 * 同時に、2つの操作が進まないようにするためである。
 *
 * 鍵は、ログのフォルダのファイルで、持ち主の pid と操作の名前を書く。ファイルは、なければ作る形で作る(確かめと作成を分けない)。
 * すでにあるときは、pid のプロセスが生きていれば、断る。いなければ、前の操作が途中で終えた残りなので、消して、取り直す。
 * pid を読めない鍵は、書いている途中かもしれないので、断る。
 * 操作が投げても、鍵は手放す。
 *
 * @param host 環境。
 * @param backend サービスを動かす仕組み。ログの場所を持つ。
 * @param operation 動かす操作の名前。ほかの操作への断りに入る。
 * @param action 鍵を持って動かす操作。
 * @throws {CliError} ほかの操作が、鍵を持っているとき。
 */
export async function withServiceLock(
  host: ServiceHost,
  backend: ServiceBackend,
  operation: ServiceOperation,
  action: () => Promise<void>,
): Promise<void> {
  const release = await takeLock(host, backend, operation);
  try {
    await action();
  } finally {
    await release();
  }
}

// 鍵を取る。鍵を手放す関数を返す。
async function takeLock(
  host: ServiceHost,
  backend: ServiceBackend,
  operation: ServiceOperation,
): Promise<() => Promise<void>> {
  await makeLogDir(host, backend);
  const path = join(dirname(backend.logPath), LOCK_NAME);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (
      await host.files.createExclusive(
        path,
        `${host.pid} ${operation}\n`,
        0o600,
      )
    ) {
      return () => host.files.remove(path);
    }
    const text = await host.files.readText(path);
    // 読む前に、持ち主が鍵を手放した。取り直す。
    if (text === undefined) continue;
    const owner = parseOwner(text);
    if (owner === undefined) {
      throw failure(
        "サービスの操作の鍵を読めません。",
        [
          `鍵のファイル: ${toOneLine(path)}`,
          "ほかの afkctl の操作が動いていなければ、このファイルを消してください。",
        ].join("\n"),
      );
    }
    if (await host.isProcessAlive(owner.pid)) {
      throw failure(
        `ほかの afkctl の操作${operationText(owner)}が、サービスを変えています（pid ${owner.pid}）。`,
        [
          "終わるのを待ってから、もう一度実行してください。",
          `鍵のファイル: ${toOneLine(path)}`,
          "pid が、別のプロセスに使われているだけで、ほかの afkctl の操作が動いていなければ、このファイルを消してください。",
        ].join("\n"),
      );
    }
    await host.files.remove(path);
  }
  throw failure(
    "サービスの操作の鍵を取れませんでした。",
    [
      "ほかの afkctl の操作が、同時に始まったかもしれません。少し待って、もう一度実行してください。",
      `鍵のファイル: ${toOneLine(path)}`,
      "動いている操作がなければ、このファイルを消してください。",
    ].join("\n"),
  );
}
