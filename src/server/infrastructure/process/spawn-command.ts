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
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { ...options.env },
    });
  } catch {
    return undefined;
  }
}

type ChildProcess = NonNullable<ReturnType<typeof spawnCommand>>;

// コマンドと、同じプロセスグループに残った子孫を、まとめて止める。
function killGroup(child: ChildProcess): void {
  try {
    process.kill(-child.pid, "SIGKILL");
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
 *
 * @param argv 実行するコマンドのパスか名前と、その引数。シェルを通さずに渡す。
 * @param options `cwd` は作業フォルダ。
 *   `env` は子に渡す環境変数のすべて。サーバーの環境は引き継がない。
 *   `timeoutMs` は、出力を読み終えるまでを諦めるミリ秒。
 * @returns 終わりまで読めた結果。起動できなかったときと、間に合わなかったときは `undefined`。
 */
export async function runCommand(
  argv: readonly string[],
  options: CommandOptions,
): Promise<CommandOutcome | undefined> {
  const child = spawnCommand(argv, options);
  if (child === undefined) return undefined;
  const { promise: deadline, resolve } = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => {
    killGroup(child);
    resolve(undefined);
  }, options.timeoutMs);
  try {
    return await Promise.race([readOutcome(child), deadline]);
  } finally {
    clearTimeout(timer);
  }
}
