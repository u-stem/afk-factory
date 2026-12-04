import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";

/** コマンドを1回動かして、終わりまで読めた結果。 */
export type CommandOutcome = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

type CommandOptions = {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly timeoutMs: number;
  readonly stdin?: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly signal?: AbortSignal | undefined;
};

// 引数は配列で渡し、シェルを通さない。
// 時間切れのときに子孫ごと止められるよう、コマンドを自分のプロセスグループの長として起動する(`detached` は setsid を呼ぶ)。
// 別のセッションになるので、サーバーの端末の Ctrl-C は、動いているコマンドに届かない。
// コマンドが見つからないときは、Bun.spawn が同期で例外を投げる。
function spawnCommand(argv: readonly string[], options: CommandOptions) {
  try {
    return Bun.spawn([...argv], {
      cwd: options.cwd,
      detached: true,
      stdin:
        options.stdin === undefined
          ? "ignore"
          : new TextEncoder().encode(options.stdin),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...options.env },
    });
  } catch {
    return undefined;
  }
}

type ChildProcess = NonNullable<ReturnType<typeof spawnCommand>>;

/**
 * `detached: true` で起動した子と、同じプロセスグループに残った子孫を、まとめて止める。
 *
 * @param pid プロセスグループの長として起動した子の pid。
 */
export function killProcessGroup(pid: number): void {
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // グループに誰も残っていなければ ESRCH になる(子孫が自分で別のセッションに移った場合など)。
    // 自分で起動したグループに SIGKILL を送るので、ほかの失敗は起きない。止める相手がいないだけなので、無視する。
  }
}

async function readOutcome(child: ChildProcess): Promise<CommandOutcome> {
  // 出力を読み終える前に終わりを待つと、出力が多いときにパイプが詰まるので、同時に待つ。
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}

/**
 * コマンドを1回動かし、`timeoutMs` ミリ秒までに読み終えた結果を返す。
 *
 * 上限は、コマンドの終わりではなく、出力を読み終えるまでにかける。
 * 孫のプロセスが標準出力を持ったまま残ると、コマンドが終わっても読み終わらず、呼び出しが返らなくなるため。
 * 時間が来たら、コマンドをプロセスグループごと止め、出力を待たずに諦める。
 * 読み終えた後も、コマンドのプロセスグループに残った子孫を止める。コマンドの外で動き続けないようにするため。
 *
 * @param argv 実行するコマンドのパスか名前と、その引数。シェルを通さずに渡す。
 * @param options `cwd` は作業フォルダ。
 *   `env` は子に渡す環境変数のすべて。サーバーの環境は引き継がない。
 *   `timeoutMs` は、出力を読み終えるまでを諦めるミリ秒。
 *   `stdin` は標準入力に渡す文字列。省くと、標準入力には何も渡さない。
 *   `registry` があれば、読み終えるまでの間、止め方を登録する。`stopAll` で止まると、間に合わなかったときと同じに扱う。
 *   `signal` があれば、合図で止める。止まると、間に合わなかったときと同じに扱う。
 * @returns 終わりまで読めた結果。起動できなかったとき、間に合わなかったとき、止められたときは `undefined`。
 */
export async function runCommand(
  argv: readonly string[],
  options: CommandOptions,
): Promise<CommandOutcome | undefined> {
  const child = spawnCommand(argv, options);
  if (child === undefined) return undefined;
  const { promise: stopped, resolve } = Promise.withResolvers<undefined>();
  const stop = () => {
    killProcessGroup(child.pid);
    resolve(undefined);
  };
  const timer = setTimeout(stop, options.timeoutMs);
  const untrack = options.registry?.track(stop);
  options.signal?.addEventListener("abort", stop, { once: true });
  if (options.signal?.aborted === true) stop();
  try {
    const outcome = await Promise.race([readOutcome(child), stopped]);
    // `&` で起動したサーバーや見張りなどが、ここで止まる。
    // 子を回収した後に pid が使い回される隙は、時間切れと同じく受け入れる(`claude-runner.ts` と同じ)。
    killProcessGroup(child.pid);
    return outcome;
  } finally {
    clearTimeout(timer);
    untrack?.();
    options.signal?.removeEventListener("abort", stop);
  }
}
