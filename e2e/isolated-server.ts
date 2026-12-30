/**
 * e2e が使う、隔離したサーバーを起動する。
 *
 * `bun preview` と同じ作り方で起動する。使い捨ての DB、データの置き場、ログインのフォルダ、偽の claude、gh と git の包み、
 * 偽の npm のレジストリ、外への通信の見張りである(`tools/fakes/`)。
 * 既定では、DB に、`bun preview` と同じ見本(`tools/showcase/`)を書く。パイプラインは流さない。
 * 自動実行は既定の切のままで、着手も起きない。
 *
 * 状態を変えるテスト(`e2e/pipeline/`)は、見本を書かずに、自分だけのサーバーを起こす。
 * 本物の origin(bare リポジトリ)と、偽の gh の置き場を持ち、サーバーのプロセスを、同じ DB のまま止めて起こし直せる。
 */

import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

import { rememberAccessKey } from "@tools/e2e-support/access-key";
import { assertIsolatedLogin } from "@tools/e2e-support/login";
import { killSleepers } from "@tools/e2e-support/sleepers";
import {
  assertNoOutsideRequests,
  startFakeRegistry,
  startNetworkGuard,
} from "@tools/fakes/fake-registry";
import { type Fakes, writeFakes } from "@tools/fakes/fakes";
import { createOrigins } from "@tools/fakes/origins";
import { serverEnv } from "@tools/fakes/server-env";
import {
  type Server,
  type SpawnedServer,
  startServerProcess,
} from "@tools/fakes/server-process";
import {
  buildShowcaseInChild,
  type BuiltShowcase,
} from "@tools/showcase/build-in-child";
import { writeLeftoverIssues } from "@tools/showcase/leftover-github";
import { writeSandboxes } from "@tools/showcase/sandboxes";

import { accessKeyPath } from "@/server/infrastructure/access-key";
import { resolveBetterleaks } from "@/server/infrastructure/betterleaks/resolve-command";
import { resolveDataHome } from "@/server/infrastructure/data-dir";

import { assertSharedClient, SHARED_CLIENT_VARIABLE } from "./shared-client";

const REPO_ROOT = join(import.meta.dir, "..");
const SHARED_CLIENT_PRELOAD = join(import.meta.dir, "shared-client.ts");

/** 起動のしかた。 */
export type IsolatedServerOptions = {
  /**
   * DB に見本を書くか。省くと書く。
   * false なら、空の DB で起こす。見本のパスは持たない。
   */
  readonly showcase?: boolean;
  /**
   * テストが、着手する(エージェントを動かす)か。省くと、動かさない。
   * true なら、サーバーが着手の前に動かす betterleaks が、見つかることを、起こす前に確かめる。
   */
  readonly startsWork?: boolean;
  /**
   * 画面を取りに行くサーバーの URL。省くと、起こしたサーバーが、自分で画面を作る。
   * 理由は、`e2e/shared-client.ts` にある。
   */
  readonly clientFrom?: string;
};

/** サーバーのプロセスを止める合図。SIGKILL は、後片付けをさせずに落とす。 */
type StopSignal = "SIGTERM" | "SIGKILL";

/** 起動した隔離サーバー。 */
export type IsolatedServer = {
  /** `http://127.0.0.1:<port>/` の形の URL。サーバーは、この Host 以外の要求を断る。起こし直すと変わる。 */
  readonly url: string;
  /** サーバーのアクセスキー。起こし直すと変わる。 */
  readonly accessKey: string;
  /** 見本で開ける画面のパス。見本に足したものから導かれる。見本を書かなければ空。 */
  readonly paths: BuiltShowcase["paths"];
  /** 使い捨ての置き場。DB、データの置き場、偽物は、この中にある。 */
  readonly root: string;
  /** サーバーが使う DB のファイル。 */
  readonly databasePath: string;
  /** 書き出した偽物と、その置き場(偽の gh の記録、origin、眠っている偽物の pid)。 */
  readonly fakes: Fakes;
  /** 外への通信の見張りに届いた通信の、最初の行。届いた順。 */
  readonly outsideRequests: () => readonly string[];
  /**
   * サーバーのプロセスだけを止める。偽物と一時フォルダは、残す。
   *
   * SIGTERM は、サーバーが子をプロセスグループごと止めて終わるのを待つ。SIGKILL は、後片付けをさせずに落とし、終わるのを待つ。
   */
  readonly stopProcess: (signal?: StopSignal) => Promise<void>;
  /** 止めたサーバーを、同じ DB と置き場で起こし直す。 */
  readonly startProcess: () => Promise<string>;
  /** SIGTERM で止めてから、起こし直す。 */
  readonly restart: () => Promise<string>;
  /** サーバーと偽物と一時フォルダを片付ける。外へ出ようとした通信があれば、片付けた後に投げる。 */
  readonly stop: () => Promise<void>;
};

/**
 * 隔離したサーバーを1つ起動する。
 *
 * @param options 起動のしかた。省くと、見本を書き、着手しない。
 * @returns 起動したサーバー。起動に失敗したときは、起こしたものを片付けて投げる。
 */
export async function startIsolatedServer(
  options: IsolatedServerOptions = {},
): Promise<IsolatedServer> {
  const {
    showcase: writesShowcase = true,
    startsWork = false,
    clientFrom,
  } = options;
  const root = await mkdtemp(join(tmpdir(), "afk-e2e-"));
  const stops: Array<() => Promise<void>> = [];
  // 外への通信の見張り。片付けの後に確かめる。
  let outside: (() => void) | undefined;
  let fakes: Fakes | undefined;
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
      // 止められなかった偽の claude と偽の caffeinate が残らないようにする。
      if (fakes !== undefined) {
        try {
          await killSleepers(fakes);
        } catch (error) {
          failures.push(error);
        }
      }
      await rm(root, { recursive: true, force: true });
      // 見張りの確かめは、片付けた後に行う。通信があれば失敗にする。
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
    const showcase = writesShowcase
      ? await buildShowcaseInChild(root, REPO_ROOT)
      : { paths: [] };
    const written = await writeFakes(join(root, "fakes"), realGit);
    fakes = written;
    // 偽の gh が、見本のリポジトリを候補に答え、設定の画面の確かめが通るよう、origin を置く。
    await createOrigins(written);
    if (writesShowcase) {
      await writeLeftoverIssues(written.ghState);
      await writeSandboxes(written.sbxState);
    }
    const registry = startFakeRegistry();
    stops.push(registry.stop);
    const guard = await startNetworkGuard();
    stops.push(guard.stop);
    outside = () => assertNoOutsideRequests(guard);
    const env = serverEnv(root, written.bin, process.env, {
      registryUrl: registry.url,
      guardUrl: guard.url,
    });
    if (clientFrom !== undefined) env[SHARED_CLIENT_VARIABLE] = clientFrom;
    // サーバーは betterleaks が見つからなければ着手しない。待ちきれずに時間切れになる前に、理由を出して止める。サーバーと同じ探し方をする。
    if (
      startsWork &&
      Bun.which(resolveBetterleaks(REPO_ROOT, env, 10_000), {
        PATH: env.PATH ?? "",
      }) === null
    ) {
      throw new Error("betterleaks was not found");
    }
    const databasePath = env.DATABASE_PATH;
    if (databasePath === undefined) throw new Error("DATABASE_PATH is not set");

    // 起こしたプロセス。起動の途中で止められても残さないよう、起こした直後に覚える。
    let spawned: SpawnedServer | undefined;
    let current: Server | undefined;
    let accessKey: string | undefined;
    stops.push(async () => {
      await spawned?.stop();
    });
    const startProcess = async () => {
      if (current !== undefined || spawned !== undefined) {
        throw new Error("The server is already running");
      }
      try {
        current = await startServerProcess(
          env,
          REPO_ROOT,
          (started) => {
            spawned = started;
          },
          undefined,
          clientFrom === undefined ? undefined : SHARED_CLIENT_PRELOAD,
        );
      } catch (error) {
        spawned = undefined;
        throw error;
      }
      if (clientFrom !== undefined) await assertSharedClient(current.url);
      // 鍵は、使い捨ての置き場にある。利用者の置き場は読まない。
      const keyFile = accessKeyPath(
        resolveDataHome(env, homedir()),
        Number(new URL(current.url).port),
      );
      accessKey = (await Bun.file(keyFile).text()).trim();
      rememberAccessKey(current.url, accessKey);
      return current.url;
    };
    const stopProcess = async (signal: StopSignal = "SIGTERM") => {
      const running = current;
      if (running === undefined) throw new Error("The server is not running");
      if (signal === "SIGKILL") {
        running.kill("SIGKILL");
        await running.exited;
      } else {
        await running.stop();
      }
      current = undefined;
      spawned = undefined;
    };
    const url = await startProcess();
    // 偽の claude のログインと、使い捨てのログインのフォルダを使っていることを確かめる。
    await assertIsolatedLogin(url, root);
    return {
      get url() {
        if (current === undefined) throw new Error("The server is not running");
        return current.url;
      },
      get accessKey() {
        if (accessKey === undefined) throw new Error("The server has no key");
        return accessKey;
      },
      paths: showcase.paths,
      root,
      databasePath,
      fakes: written,
      outsideRequests: () => guard.attempts,
      stopProcess,
      startProcess,
      restart: async () => {
        await stopProcess();
        return startProcess();
      },
      stop,
    };
  } catch (error) {
    await stop().catch(() => {});
    throw error;
  }
}
