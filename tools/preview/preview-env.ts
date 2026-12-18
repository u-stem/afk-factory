/**
 * `bun preview` が、開発モードのサーバーに渡す環境と、待ち受けるポートの決め方。
 */

import { serverEnv } from "@tools/ui-check/server-env";

import {
  DEVELOPMENT_PORT,
  PRODUCTION_PORT,
  WORKTREE_PORT_COUNT,
} from "@/server/infrastructure/listen-port";

// 本物のファクトリーのポート。本番から、開発と worktree の開発サーバーの最後までを含む。
// 見本をここに置くと、本物と取り違えて、人だけの操作を押してしまう。
const REAL_FACTORY_FIRST_PORT = PRODUCTION_PORT;
const REAL_FACTORY_LAST_PORT = DEVELOPMENT_PORT + WORKTREE_PORT_COUNT;

// 空きポートを探す回数の上限。OS が選ぶ空きポートは、本物のファクトリーのポートに当たらないので、実際は1回で済む。
const PORT_ATTEMPTS = 20;

/**
 * ポートが、本物のファクトリーが使う範囲に入るかを答える。
 *
 * @param port ポート番号。
 */
export function isRealFactoryPort(port: number): boolean {
  return port >= REAL_FACTORY_FIRST_PORT && port <= REAL_FACTORY_LAST_PORT;
}

/**
 * 見本のサーバーに渡す環境変数を作る。
 *
 * 撮影のサーバー(`serverEnv`)と同じ隔離を使い、本番モードの指定(`NODE_ENV`)だけを外す。
 * 外すと、サーバーは開発モードで動き、画面のコードの変更が HMR で映る。
 * 開発モードでは、使い捨ての置き場の確かめが働かないので、DB とデータの置き場とログインのフォルダとポートは、ここで必ず渡す。
 *
 * @param root 見本を置いた使い捨てのフォルダ(`buildShowcase` に渡したもの)。
 * @param fakesBin 偽の claude、gh、git の包み、caffeinate を置いたフォルダ。
 * @param parent `bun preview` を動かした環境。許した変数だけを写す。
 * @param network 偽のレジストリの URL と、外への通信の見張りの URL。
 * @param port サーバーが待ち受けるポート。
 * @returns サーバーに渡す環境変数のすべて。
 * @throws ポートが、本物のファクトリーが使う範囲のとき。
 */
export function previewEnv(
  root: string,
  fakesBin: string,
  parent: Readonly<Record<string, string | undefined>>,
  network: { readonly registryUrl: string; readonly guardUrl: string },
  port: number,
): Record<string, string> {
  if (isRealFactoryPort(port)) {
    throw new Error(
      `The preview must not use ${REAL_FACTORY_FIRST_PORT} to ${REAL_FACTORY_LAST_PORT}: those are the ports of the real factory`,
    );
  }
  const env = serverEnv(root, fakesBin, parent, network, port);
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => name !== "NODE_ENV"),
  );
}

/**
 * 手元の空きポートを1つ選ぶ。
 *
 * 選んだ後に手放すので、別のプロセスが取る可能性は残る。取られたときは、サーバーが使用中で止まる。
 *
 * @returns 本物のファクトリーのポートに当たらない、空きポート。
 * @throws 空きポートが見つからなかったとき。
 */
export function chooseFreePort(): number {
  for (let attempt = 0; attempt < PORT_ATTEMPTS; attempt += 1) {
    const probe = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: { data() {} },
    });
    const port = probe.port;
    probe.stop(true);
    if (!isRealFactoryPort(port)) return port;
  }
  throw new Error("No free port for the preview");
}
