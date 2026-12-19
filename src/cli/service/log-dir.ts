import { dirname } from "node:path";

import type { ServiceBackend } from "@/cli/service/backend";
import type { ServiceHost } from "@/cli/service/host";

/**
 * ログのフォルダを作る。
 *
 * launchd は、ログの親のフォルダを作らない。
 * サービスの操作の鍵も、このフォルダに置く。
 *
 * @param host 環境。
 * @param backend サービスを動かす仕組み。ログの場所を持つ。
 */
export async function makeLogDir(
  host: ServiceHost,
  backend: ServiceBackend,
): Promise<void> {
  await host.files.makeDir(dirname(backend.logPath), 0o700);
}
