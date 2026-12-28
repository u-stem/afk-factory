/**
 * `bun preview` と e2e が、隔離したサーバーを起動して止める。
 *
 * サーバーの環境変数は `server-env.ts` が作る。ここは、プロセスを起こして URL を読み、止めるところだけを持つ。
 */

// サーバーが止まるのを待つ時間。過ぎたら SIGKILL で止める。
const SERVER_STOP_MS = 10_000;

// サーバーが起動して URL を出すのを待つ時間。過ぎたら失敗にする。起動が詰まったときに、いつまでも待たないため。
const SERVER_START_MS = 30_000;

/** 起動したサーバー。 */
export type Server = {
  /** 実際に割り当てられたポートを含む、`http://127.0.0.1:<port>/` の形の URL。 */
  readonly url: string;
  /** サーバーを止める。SIGTERM で止め、時間内に終わらなければ SIGKILL で止める。 */
  readonly stop: () => Promise<void>;
  /** サーバーのプロセスが終わるのを待つ。 */
  readonly exited: Promise<unknown>;
  /** サーバーのプロセスだけに、合図を送る。後片付けをさせずに落とす確かめに使う(SIGKILL)。待たない。 */
  readonly kill: (signal: NodeJS.Signals) => void;
};

/** 起動の途中で渡す、止める手段。URL が出る前に呼び出し側が止められるよう、すぐ渡す。 */
export type SpawnedServer = Pick<Server, "stop" | "exited">;

/**
 * サーバーを起動し、起動のログに出る URL を読む。
 *
 * 実行中の Bun をそのまま使い、mise で固定した版でサーバーも動かす。
 *
 * @param env サーバーに渡す環境変数のすべて。`serverEnv` の戻り値を渡す。
 * @param cwd サーバーを動かすリポジトリの根。
 * @param onSpawned プロセスを起こした直後に呼ぶ。起動の途中で止められても、サーバーを残さないよう、止める手段をすぐ受け取る。
 * @param startTimeoutMs URL が出るのを待つ時間(ミリ秒)。テストが短くするために渡す。
 * @param preload サーバーより先に読むファイル。省くと、何も読まない。
 * @returns URL が出た後のサーバー。URL が出る前に終わるか、時間が過ぎれば、サーバーを止めて例外を投げる。
 */
export async function startServerProcess(
  env: Record<string, string>,
  cwd: string,
  onSpawned?: (spawned: SpawnedServer) => void,
  startTimeoutMs = SERVER_START_MS,
  preload?: string,
): Promise<Server> {
  const flags = preload === undefined ? [] : ["--preload", preload];
  const server = Bun.spawn([process.execPath, ...flags, "src/server/main.ts"], {
    cwd,
    env,
    stdout: "pipe",
    stderr: "inherit",
  });
  // SIGTERM で止める。サーバーは、子(偽の claude など)をプロセスグループごと止めてから終わる。
  const stop = async () => {
    server.kill("SIGTERM");
    const timer = setTimeout(() => server.kill("SIGKILL"), SERVER_STOP_MS);
    await server.exited;
    clearTimeout(timer);
  };
  onSpawned?.({ stop, exited: server.exited });

  // 起動のログに出る URL から、実際に割り当てられたポートを知る。
  // URL を見つけた後も、読み続けて捨てる。読まないと、ログがパイプに詰まってサーバーが止まるため。
  const { promise: found, resolve } = Promise.withResolvers<
    string | undefined
  >();
  let output = "";
  let listening = false;
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of server.stdout) {
      if (listening) continue;
      output += decoder.decode(chunk, { stream: true });
      const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(output)?.[0];
      if (url !== undefined) {
        listening = true;
        resolve(url);
      }
    }
    resolve(undefined);
  })();
  let timer: Timer | undefined;
  const timedOut = new Promise<"timed_out">((resolve) => {
    timer = setTimeout(() => resolve("timed_out"), startTimeoutMs);
  });
  let url: string | undefined;
  try {
    url = await Promise.race([found, timedOut]);
  } finally {
    clearTimeout(timer);
  }
  if (url !== undefined && url !== "timed_out") {
    return {
      url,
      stop,
      exited: server.exited,
      kill: (signal) => server.kill(signal),
    };
  }
  await stop();
  throw new Error(
    url === "timed_out"
      ? `Server did not print its URL within ${startTimeoutMs} ms:\n${output}`
      : `Server exited before printing its URL:\n${output}`,
  );
}
