/**
 * e2e が使う、隔離したサーバーを起動する。
 *
 * ui-check と同じ作り方で起動する。使い捨ての DB、データの置き場、ログインのフォルダ、偽の claude、gh と git の包み、
 * 偽の npm のレジストリ、外への通信の見張りである(`tools/ui-check/`)。
 * 見本の流れは流さない。自動実行は既定の切のままで、着手も起きない。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  assertNoOutsideRequests,
  startFakeRegistry,
  startNetworkGuard,
} from "@tools/ui-check/fake-registry";
import { writeFakes } from "@tools/ui-check/fakes";
import { serverEnv } from "@tools/ui-check/server-env";
import { startServerProcess } from "@tools/ui-check/server-process";

const REPO_ROOT = join(import.meta.dir, "..");

/** 起動した隔離サーバー。 */
export type IsolatedServer = {
  /** `http://127.0.0.1:<port>/` の形の URL。サーバーは、この Host 以外の要求を断る。 */
  readonly url: string;
  /** サーバーと偽物と一時フォルダを片付ける。外へ出ようとした通信があれば、片付けた後に投げる。 */
  readonly stop: () => Promise<void>;
};

/**
 * 隔離したサーバーを1つ起動する。
 *
 * @returns 起動したサーバー。起動に失敗したときは、起こしたものを片付けて投げる。
 */
export async function startIsolatedServer(): Promise<IsolatedServer> {
  const root = await mkdtemp(join(tmpdir(), "afk-e2e-"));
  const stops: Array<() => Promise<void>> = [];
  const stop = async () => {
    // 起こした順の逆に止める。サーバーを先に止めて、偽のレジストリと見張りが後に残らないようにする。
    for (const step of stops.toReversed()) await step();
    await rm(root, { recursive: true, force: true });
  };
  try {
    const realGit = Bun.which("git");
    if (realGit === null) throw new Error("git is not on the PATH");
    const fakes = await writeFakes(join(root, "fakes"), realGit);
    const registry = startFakeRegistry();
    stops.push(registry.stop);
    const guard = await startNetworkGuard();
    stops.push(async () => {
      await guard.stop();
      assertNoOutsideRequests(guard);
    });
    const env = serverEnv(root, fakes.bin, process.env, {
      registryUrl: registry.url,
      guardUrl: guard.url,
    });
    const server = await startServerProcess(env, REPO_ROOT, ({ stop }) => {
      stops.push(stop);
    });
    return { url: server.url, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
