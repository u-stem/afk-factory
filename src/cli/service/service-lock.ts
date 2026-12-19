import { dirname, join } from "node:path";

import { failure } from "@/cli/errors";
import type { ServiceBackend } from "@/cli/service/backend";
import type { ServiceHost } from "@/cli/service/host";
import { makeLogDir } from "@/cli/service/log-dir";

// サービスの操作の鍵のファイルの名前。サービスのログのフォルダに置く。
// 鍵そのもの(OS が持ち主の終了で外す)と、持ち主を伝えるだけのファイルは、別のファイルである。
const LOCK_NAME = "service.lock.db";
const OWNER_NAME = "service.lock";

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
 * 鍵は、OS の排他の鍵である。持ち主のプロセスが、どう終わっても、OS が外す。残りの鍵は、できない。
 * 持ち主の pid と操作の名前は、別のファイルに書く。断る文に入れるだけで、鍵の判断には使わない。
 * 書いた持ち主が、もういないとき、読めないときは、名前と pid を省いて断る。
 * 操作が投げても、鍵は手放す。
 *
 * @param host 環境。
 * @param backend サービスを動かす仕組み。ログの場所を持つ。
 * @param operation 動かす操作の名前。ほかの操作への断りに入る。
 * @param action 鍵を持って動かす操作。
 * @returns 操作の結果。
 * @throws {CliError} ほかの操作が、鍵を持っているとき。
 */
export async function withServiceLock<T>(
  host: ServiceHost,
  backend: ServiceBackend,
  operation: ServiceOperation,
  action: () => Promise<T>,
): Promise<T> {
  await makeLogDir(host, backend);
  const folder = dirname(backend.logPath);
  const ownerPath = join(folder, OWNER_NAME);
  const lock = await host.files.lockExclusive(join(folder, LOCK_NAME));
  if (lock === undefined) throw await refusal(host, ownerPath);
  try {
    await host.files.writeText(ownerPath, `${host.pid} ${operation}\n`, 0o600);
    return await action();
  } finally {
    try {
      // 鍵を手放す前に消す。手放した後に消すと、次の持ち主が書いたものを消しうる。
      await host.files.remove(ownerPath);
    } finally {
      await lock.release();
    }
  }
}

// 鍵を持つ操作を伝える断り。持ち主のファイルが読めて、そのプロセスが生きていれば、名前と pid を添える。
async function refusal(host: ServiceHost, ownerPath: string) {
  const text = await host.files.readText(ownerPath);
  const owner = text === undefined ? undefined : parseOwner(text);
  const known = owner !== undefined && (await host.isProcessAlive(owner.pid));
  return failure(
    known
      ? `ほかの afkctl の操作${operationText(owner)}が、サービスを変えています（pid ${owner.pid}）。`
      : "ほかの afkctl の操作が、サービスを変えています。",
    "終わるのを待ってから、もう一度実行してください。",
  );
}
