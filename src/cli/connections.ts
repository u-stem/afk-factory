/**
 * `afkctl` がサーバーと話す2つの道を、まとめて作る。
 *
 * どちらもアクセスキーを添えるが、鍵の置き場の決め方が違う。
 * ふつうのコマンドは、シェルの環境の置き場を読む。
 * サービスの操作は、インストール済みの定義の置き場を読む(`service/real-host.ts`)。
 */

import { accessKeyReader, withAccessKey } from "@/cli/access-key";
import type { Transport } from "@/cli/client";
import type { ServiceHost } from "@/cli/service/host";
import { createServiceHost, type HostOptions } from "@/cli/service/real-host";

/**
 * ふつうのコマンドの送信の関数と、サービスの操作の環境を作る。
 *
 * @param options `createServiceHost` に渡すもの。`transport` は、鍵を添えない送信の関数。
 */
export function createConnections(options: HostOptions): {
  readonly transport: Transport;
  readonly service: ServiceHost;
} {
  return {
    transport: withAccessKey(
      options.transport,
      accessKeyReader(options.env, options.home),
    ),
    service: createServiceHost(options),
  };
}
