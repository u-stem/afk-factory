import { afterEach, describe, expect, test } from "bun:test";

import {
  callsTo,
  commitToOrigin,
  folder,
  FULL_NAME,
  gitOk,
  origin,
  synced,
  useScratch,
  workspace,
  wrappedGitEnv,
} from "@/server/infrastructure/git/git-workspace.test-support";
import {
  serveRepositories,
  type Transfer,
} from "@/server/infrastructure/git/stalling-server.test-support";

useScratch();

// 止まったとみなすまでの秒。git が受ける、いちばん短い長さ。
const STALL_SECONDS = 1;

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

// origin を配るサーバーを起こして、その URL を返す。
function served(transfer: Transfer): string {
  const server = serveRepositories(folder, transfer);
  stops.push(server.stop);
  return server.url("origin.git");
}

function against(
  url: string,
  limits: {
    stallSeconds?: number;
    lsRemoteTimeoutMs?: number;
    timeoutMs?: number;
  } = {},
) {
  return workspace({
    cloneUrl: () => url,
    stallSeconds: STALL_SECONDS,
    cloneStallSeconds: STALL_SECONDS,
    ...limits,
  });
}

// `Operation too slow` は、git が使う libcurl の、遅すぎる転送を止めたときの文。
function givenUp(subcommand: string) {
  return {
    ok: false,
    detail: expect.stringMatching(
      new RegExp(`^git ${subcommand} failed: .*Operation too slow`, "s"),
    ),
  } as const;
}

describe("the default stall windows", () => {
  // 最初の複製は、続きから受け取れないので、長く待つ。
  test.each([
    ["clone", 300],
    ["ls-remote", 60],
    ["fetch", 60],
  ])("passes git %s a window of %d seconds", async (subcommand, seconds) => {
    commitToOrigin({ "a.txt": "a" });

    await workspace({ env: wrappedGitEnv() }).sync(FULL_NAME);

    expect(callsTo(subcommand)[0]).toContain(
      ` -c http.lowSpeedLimit=1 -c http.lowSpeedTime=${seconds} ${subcommand} `,
    );
  });
});

describe("a transfer that stopped", () => {
  test("gives up the first clone", async () => {
    commitToOrigin({ "a.txt": "a" });

    const result = await against(served("no-answer")).sync(FULL_NAME);

    expect(result).toEqual(givenUp("clone"));
  });

  test("gives up ls-remote", async () => {
    commitToOrigin({ "a.txt": "a" });
    await synced();

    const result = await against(served("no-answer")).sync(FULL_NAME);

    expect(result).toEqual(givenUp("ls-remote"));
  });

  test("gives up the fetch of a pull request head", async () => {
    commitToOrigin({ "a.txt": "a" });
    await synced();

    const result = await against(served("no-answer")).fetchPullRequestHead(
      FULL_NAME,
      1,
    );

    expect(result).toEqual(givenUp("fetch"));
  });
});

describe("a transfer that is slow but moving", () => {
  // 参照の一覧の転送は、1回で3秒ほどかかり、`sync` は2回読む。
  test("is not cut even when it takes longer than the stall window", async () => {
    commitToOrigin({ "a.txt": "a" });
    await synced();
    gitOk([`--git-dir=${origin}`, "update-server-info"]);

    const result = await against(served("trickle")).sync(FULL_NAME);

    expect(result).toMatchObject({ ok: true });
  }, 30_000);
});

describe("ls-remote", () => {
  // libcurl の、止まった転送の見張りは、TLS の握手の間は効かない。全体の上限で切る。
  test("has a shorter overall limit than the other commands", async () => {
    commitToOrigin({ "a.txt": "a" });
    await synced();

    const result = await against(served("no-answer"), {
      stallSeconds: 60,
      lsRemoteTimeoutMs: 500,
      // ほかのコマンドの上限でも同じ結果になる。短い上限が効かなければ、テストの上限を超えて落ちるよう、長くする。
      timeoutMs: 60_000,
    }).sync(FULL_NAME);

    expect(result).toEqual({
      ok: false,
      detail: "git ls-remote could not run or did not finish",
    });
  });
});
