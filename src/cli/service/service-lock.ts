import { dirname, join } from "node:path";

import { failure } from "@/cli/errors";
import { toOneLine } from "@/cli/lib/text";
import type { ServiceBackend } from "@/cli/service/backend";
import type { ServiceHost } from "@/cli/service/host";
import { makeLogDir } from "@/cli/service/log-dir";

// サービスの操作の鍵のファイルの名前。サービスのログのフォルダに置く。
const LOCK_NAME = "service.lock";

// 作った直後の鍵は、中身がまだ空のことがある。書き終えるのを待つ時間(ミリ秒)。
const EMPTY_LOCK_WAIT_MS = 100;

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
 * @returns 操作の結果。
 * @throws {CliError} ほかの操作が、鍵を持っているとき。
 */
export async function withServiceLock<T>(
  host: ServiceHost,
  backend: ServiceBackend,
  operation: ServiceOperation,
  action: () => Promise<T>,
): Promise<T> {
  const release = await takeLock(host, backend, operation);
  try {
    return await action();
  } finally {
    await release();
  }
}

// 鍵を読む。作った直後で、まだ中身が書かれていないときは、少し待って、もう一度読む。
async function readLock(
  host: ServiceHost,
  path: string,
): Promise<string | undefined> {
  const text = await host.files.readText(path);
  if (text === undefined || text.trim() !== "") return text;
  await host.sleep(EMPTY_LOCK_WAIT_MS);
  return await host.files.readText(path);
}

// 鍵を手放す。持ち主が自分のときだけ消す。ほかの持ち主の鍵は、残す。
async function releaseLock(host: ServiceHost, path: string): Promise<void> {
  const text = await host.files.readText(path);
  if (text !== undefined && parseOwner(text)?.pid === host.pid) {
    await host.files.remove(path);
  }
}

/**
 * 持ち主のいない鍵を、取り除く。
 *
 * 消す前に、自分だけの名前へ移す。直接消すと、2つの操作が同時に残りの鍵を見つけたとき、
 * 片方が取り直した新しい鍵を、もう片方が消してしまうためである。
 * 移したものが、見立てた持ち主の鍵でなければ、ほかの操作の新しい鍵を移したので、元に戻す。
 *
 * @returns 取り除けたか。取り除けなかったときは、取り直しても、鍵は取れない。
 */
async function removeStale(
  host: ServiceHost,
  path: string,
  owner: Owner,
): Promise<boolean> {
  const moved = `${path}.${host.pid}.stale`;
  try {
    await host.files.rename(path, moved);
  } catch {
    // 先に、ほかの操作が取り除いた。取り直しで、様子を見る。
    return true;
  }
  const text = await host.files.readText(moved);
  if (text === undefined || parseOwner(text)?.pid === owner.pid) {
    await host.files.remove(moved);
    return true;
  }
  await host.files.createExclusive(path, text, 0o600);
  await host.files.remove(moved);
  return false;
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
      return () => releaseLock(host, path);
    }
    const text = await readLock(host, path);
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
    if (!(await removeStale(host, path, owner))) break;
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
