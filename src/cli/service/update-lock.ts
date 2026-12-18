import { dirname, join } from "node:path";

import { failure } from "@/cli/errors";
import { toOneLine } from "@/cli/lib/text";
import type { ServiceBackend } from "@/cli/service/backend";
import type { ServiceHost } from "@/cli/service/host";
import { makeLogDir } from "@/cli/service/service";

// 更新の鍵のファイルの名前。サービスのログのフォルダに置く。
const LOCK_NAME = "update.lock";

/**
 * 更新の鍵を取る。同時に、2つの `afkctl update` が進まないようにする。
 *
 * 鍵は、ログのフォルダのファイルで、持ち主の pid を書く。ファイルは、なければ作る形で作る(確かめと作成を分けない)。
 * すでにあるときは、pid のプロセスが生きていれば、断る。いなければ、前の更新が途中で終えた残りなので、消して、取り直す。
 * pid を読めない鍵は、書いている途中かもしれないので、断る。
 *
 * @param host 環境。
 * @param backend サービスを動かす仕組み。ログの場所を持つ。
 * @returns 鍵を返す関数。更新が終わったら、必ず呼ぶ。
 * @throws {CliError} ほかの更新が、鍵を持っているとき。
 */
export async function takeUpdateLock(
  host: ServiceHost,
  backend: ServiceBackend,
): Promise<() => Promise<void>> {
  await makeLogDir(host, backend);
  const path = join(dirname(backend.logPath), LOCK_NAME);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (await host.files.createExclusive(path, `${host.pid}\n`, 0o600)) {
      return () => host.files.remove(path);
    }
    const text = await host.files.readText(path);
    const owner = Number(text?.trim());
    if (!Number.isInteger(owner) || owner <= 0) {
      throw failure(
        "更新の鍵を読めません。",
        [
          `鍵のファイル: ${toOneLine(path)}`,
          "ほかの afkctl update が動いていなければ、このファイルを消してください。",
        ].join("\n"),
      );
    }
    if (await host.isProcessAlive(owner)) {
      throw failure(
        `ほかの afkctl update が動いています（pid ${owner}）。`,
        [
          "終わるのを待ってから、もう一度実行してください。",
          `鍵のファイル: ${toOneLine(path)}`,
          "pid が、別のプロセスに使われているだけで、ほかの afkctl update が動いていなければ、このファイルを消してください。",
        ].join("\n"),
      );
    }
    await host.files.remove(path);
  }
  throw failure(
    "更新の鍵を取れませんでした。",
    [
      "ほかの afkctl update が、同時に始まったかもしれません。少し待って、もう一度実行してください。",
      `鍵のファイル: ${toOneLine(path)}`,
      "動いている更新がなければ、このファイルを消してください。",
    ].join("\n"),
  );
}
