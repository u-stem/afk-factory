/**
 * e2e が使う、隔離したサーバーを起動する。
 *
 * ui-check と同じ作り方で起動する。使い捨ての DB、データの置き場、ログインのフォルダ、偽の claude、gh と git の包み、
 * 偽の npm のレジストリ、外への通信の見張りである(`tools/ui-check/`)。
 * DB には、`bun preview` と同じ見本(`tools/showcase/`)を書く。見本の流れ(パイプライン)は流さない。
 * 自動実行は既定の切のままで、着手も起きない。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { assertIsolatedLogin } from "@tools/e2e-support/login";
import {
  buildShowcaseInChild,
  type BuiltShowcase,
} from "@tools/showcase/build-in-child";
import {
  assertNoOutsideRequests,
  startFakeRegistry,
  startNetworkGuard,
} from "@tools/ui-check/fake-registry";
import { writeFakes } from "@tools/ui-check/fakes";
import { createOrigins } from "@tools/ui-check/origins";
import { serverEnv } from "@tools/ui-check/server-env";
import { startServerProcess } from "@tools/ui-check/server-process";

const REPO_ROOT = join(import.meta.dir, "..");

/** 起動した隔離サーバー。 */
export type IsolatedServer = {
  /** `http://127.0.0.1:<port>/` の形の URL。サーバーは、この Host 以外の要求を断る。 */
  readonly url: string;
  /** 見本で開ける画面のパス。見本に足したものから導かれる。 */
  readonly paths: BuiltShowcase["paths"];
  /** サーバーと偽物と一時フォルダを片付ける。外へ出ようとした通信があれば、片付けた後に投げる。 */
  readonly stop: () => Promise<void>;
};

/**
 * 見本を書いた、隔離したサーバーを1つ起動する。
 *
 * @returns 起動したサーバー。起動に失敗したときは、起こしたものを片付けて投げる。
 */
export async function startIsolatedServer(): Promise<IsolatedServer> {
  const root = await mkdtemp(join(tmpdir(), "afk-e2e-"));
  const stops: Array<() => Promise<void>> = [];
  // 外への通信の見張り。片付けの後に確かめる。
  let outside: (() => void) | undefined;
  let stopping: Promise<void> | undefined;
  // 何度呼んでも、片付けは1回だけ行う。起動の失敗の後の呼び出しも、これを通る。
  const stop = () => {
    stopping ??= (async () => {
      const failures: unknown[] = [];
      // 起こした順の逆に止める。サーバーを先に止めて、偽のレジストリと見張りが後に残らないようにする。
      // 1つが失敗しても、残りと一時フォルダの削除は続ける。
      for (const step of stops.toReversed()) {
        try {
          await step();
        } catch (error) {
          failures.push(error);
        }
      }
      await rm(root, { recursive: true, force: true });
      // 見張りの確かめは、片付けた後に行う。通信があれば、撮影のときと同じく失敗にする。
      try {
        outside?.();
      } catch (error) {
        failures.push(error);
      }
      if (failures.length > 0) {
        throw new AggregateError(failures, "Failed to stop the e2e server");
      }
    })();
    return stopping;
  };
  try {
    const realGit = Bun.which("git");
    if (realGit === null) throw new Error("git is not on the PATH");
    // 見本は、子のプロセスで、いつも今のコードで作る。DB は `serverEnv` が指す場所に置く。
    const showcase = await buildShowcaseInChild(root, REPO_ROOT);
    const fakes = await writeFakes(join(root, "fakes"), realGit);
    // 偽の gh が、見本のリポジトリを候補に答え、設定の画面の確かめが通るよう、origin を置く。
    await createOrigins(fakes);
    const registry = startFakeRegistry();
    stops.push(registry.stop);
    const guard = await startNetworkGuard();
    stops.push(guard.stop);
    outside = () => assertNoOutsideRequests(guard);
    const env = serverEnv(root, fakes.bin, process.env, {
      registryUrl: registry.url,
      guardUrl: guard.url,
    });
    const server = await startServerProcess(env, REPO_ROOT, ({ stop }) => {
      stops.push(stop);
    });
    // 偽の claude のログインと、使い捨てのログインのフォルダを使っていることを確かめる。
    await assertIsolatedLogin(server.url, root);
    return { url: server.url, paths: showcase.paths, stop };
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
}
