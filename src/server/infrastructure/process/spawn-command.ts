import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";

/**
 * リポジトリが決めるコマンドの出力の、先頭と末尾に、それぞれ残す大きさ(バイト)。
 *
 * 出力の止まらないコマンドが、時間の上限まで動いても、サーバーのメモリを使い切らないようにするため。
 * 使う側が載せて走査する長さ(数万文字)より、十分に長くする。
 * 点検だけは、前に見送った問題と同じかを、出力の全体で比べる。両端を合わせた長さを超えると、同じ問題でも違うと読むことがある。
 */
export const COMMAND_OUTPUT_SIDE_BYTES = 1024 * 1024;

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
  /** 標準出力の大きさの上限(バイト)。超えたら、コマンドを止めて、出力を捨てる。省くと、上限を置かない。 */
  readonly maxStdoutBytes?: number | undefined;
  /** 標準出力と標準エラーの、先頭と末尾に、それぞれ残す大きさ(バイト)。間は捨てる。省くと、全部を残す。 */
  readonly keptSideBytes?: number | undefined;
  readonly registry?: ProcessRegistry | undefined;
  /** 真なら、作業の子として数えない(`registry` の `background`)。止めるときには止まる。読むだけの子に使う。 */
  readonly background?: boolean | undefined;
  readonly signal?: AbortSignal | undefined;
};

// 引数は配列で渡し、シェルを通さない。
// 時間切れのときに子孫ごと止められるよう、コマンドを自分のプロセスグループの長として起動する(`detached` は setsid を呼ぶ)。
// 別のセッションになるので、サーバーの端末の Ctrl-C は、動いているコマンドに届かない。
// コマンドが見つからないときは、Bun.spawn が同期で例外を投げる。
// `output` は、標準出力と標準エラーの扱い。読む呼び出しは `pipe`、読まない呼び出しは `ignore`。
function spawnDetached<const Output extends "pipe" | "ignore">(
  argv: readonly string[],
  options: Pick<CommandOptions, "cwd" | "env" | "stdin">,
  output: Output,
) {
  try {
    return Bun.spawn([...argv], {
      cwd: options.cwd,
      detached: true,
      stdin:
        options.stdin === undefined
          ? "ignore"
          : new TextEncoder().encode(options.stdin),
      stdout: output,
      stderr: output,
      env: { ...options.env },
    });
  } catch {
    return undefined;
  }
}

function spawnCommand(argv: readonly string[], options: CommandOptions) {
  return spawnDetached(argv, options, "pipe");
}

type ChildProcess = NonNullable<ReturnType<typeof spawnCommand>>;

/**
 * 終わりを待たずに動かし続けるコマンドを起動する。
 *
 * 標準入力と出力は使わない。止めるのは呼ぶ側で、`killProcessGroup` を使う。
 * 自分のプロセスグループの長として起動する理由と、シェルを通さない理由は、`spawnDetached` と同じ。
 *
 * @param argv 実行するコマンドのパスか名前と、その引数。
 * @param options `cwd` は作業フォルダ。`env` は子に渡す環境変数のすべて。サーバーの環境は引き継がない。
 * @returns 起動した子。起動できなかったとき(コマンドが見つからないなど)は `undefined`。
 */
export function startCommand(
  argv: readonly string[],
  options: Pick<CommandOptions, "cwd" | "env">,
) {
  return spawnDetached(argv, options, "ignore");
}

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

// 標準出力を、`maxBytes` を超えるまで読む。超えたら、`onOverflow` を呼び、読むのをやめて undefined を返す。
async function readCapped(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onOverflow: () => void,
): Promise<string | undefined> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of stream) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      onOverflow();
      return undefined;
    }
    chunks.push(chunk);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

// 先頭と末尾の `side` バイトずつだけを持ちながら、終わりまで読む。間を捨てたときは、2つを改行でつなぐ。
// 途中で読むのをやめると、コマンドが詰まるか、失敗に変わる。終わり方を変えないよう、捨てる分も読む。
async function readEnds(
  stream: ReadableStream<Uint8Array>,
  side: number,
): Promise<string> {
  const head: Uint8Array[] = [];
  let headBytes = 0;
  let tail: Uint8Array[] = [];
  let tailBytes = 0;
  let dropped = false;
  for await (const chunk of stream) {
    const room = side - headBytes;
    if (room > 0) {
      // 空の切り出しも、元のバッファを離さない。埋まった後は、足さない。
      const start = chunk.subarray(0, room);
      head.push(start);
      headBytes += start.byteLength;
      if (chunk.byteLength <= room) continue;
    }
    const rest = room > 0 ? chunk.subarray(room) : chunk;
    tail.push(rest);
    tailBytes += rest.byteLength;
    // 届くたびに詰めると、細かい出力で遅くなる。2倍まで溜めてから詰める。
    if (tailBytes > side * 2) {
      // 写して持つ。切り出しのままだと、捨てた分のメモリも残る。
      tail = [new Uint8Array(Buffer.concat(tail).subarray(-side))];
      tailBytes = side;
      dropped = true;
    }
  }
  const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  if (!dropped && tailBytes <= side) {
    return decode(Buffer.concat([...head, ...tail]));
  }
  const end = Buffer.concat(tail).subarray(-side);
  return `${decode(Buffer.concat(head))}\n${decode(end)}`;
}

// 読み終えた結果。標準出力が上限を超えたときは、コマンドを止めて `too_large` を返す。
async function readOutcome(
  child: ChildProcess,
  {
    maxStdoutBytes,
    keptSideBytes,
  }: Pick<CommandOptions, "maxStdoutBytes" | "keptSideBytes">,
): Promise<CommandOutcome | "too_large"> {
  const read = (stream: ReadableStream<Uint8Array>) =>
    keptSideBytes === undefined
      ? new Response(stream).text()
      : readEnds(stream, keptSideBytes);
  // 出力を読み終える前に終わりを待つと、出力が多いときにパイプが詰まるので、同時に待つ。
  const [stdout, stderr, exitCode] = await Promise.all([
    maxStdoutBytes === undefined
      ? read(child.stdout)
      : readCapped(child.stdout, maxStdoutBytes, () =>
          killProcessGroup(child.pid),
        ),
    read(child.stderr),
    child.exited,
  ]);
  return stdout === undefined ? "too_large" : { exitCode, stdout, stderr };
}

/**
 * コマンドを1回動かした結果。
 *
 * `not_started` は、起動できなかったこと(コマンドが見つからないなど)。
 * `stopped` は、期限までに読み終えられずに止めたこと。`registry` の `stopAll` と `signal` で止めたときも同じ。
 */
export type CommandResult = CommandOutcome | "not_started" | "stopped";

/**
 * 標準出力の上限を置いて動かした結果。
 *
 * `too_large` は、標準出力が `maxStdoutBytes` を超えたので、コマンドを止めたこと。時間切れ(`stopped`)とは別に扱う。
 */
export type CappedCommandResult = CommandResult | "too_large";

/**
 * コマンドを1回動かし、`timeoutMs` ミリ秒までに読み終えた結果を返す。起動できなかったときと、止めたときを分けて返す。
 *
 * 上限は、コマンドの終わりではなく、出力を読み終えるまでにかける。
 * 孫のプロセスが標準出力を持ったまま残ると、コマンドが終わっても読み終わらず、呼び出しが返らなくなるため。
 * 時間が来たら、コマンドをプロセスグループごと止め、出力を待たずに諦める。
 * 読み終えた後と、読み取りが投げたときも、コマンドのプロセスグループに残ったプロセスを止める。コマンドの外で動き続けないようにするため。
 *
 * @param argv 実行するコマンドのパスか名前と、その引数。シェルを通さずに渡す。
 * @param options `cwd` は作業フォルダ。
 *   `env` は子に渡す環境変数のすべて。サーバーの環境は引き継がない。
 *   `timeoutMs` は、出力を読み終えるまでを諦めるミリ秒。
 *   `stdin` は標準入力に渡す文字列。省くと、標準入力には何も渡さない。
 *   `maxStdoutBytes` は標準出力の大きさの上限。超えたら、プロセスグループごと止めて、`too_large` を返す。省くと、`too_large` は返らない。
 *   `keptSideBytes` は、標準出力と標準エラーの、先頭と末尾に残す大きさ。長い出力は、間を捨てて、2つを改行でつなぐ。コマンドは止めない。
 *   `registry` があれば、読み終えるまでの間、止め方を登録する。`stopAll` で止まると、`stopped` になる。
 *   `background` が真なら、その子を作業として数えない。止めるときには止まる。
 *   `signal` があれば、合図で止める。止まると、`stopped` になる。
 * @returns 終わりまで読めた結果か、`not_started` か `stopped`。`maxStdoutBytes` を渡したときは、`too_large` もある。
 */
export function runCommandResult(
  argv: readonly string[],
  options: CommandOptions & { readonly maxStdoutBytes?: undefined },
): Promise<CommandResult>;
export function runCommandResult(
  argv: readonly string[],
  options: CommandOptions,
): Promise<CappedCommandResult>;
export async function runCommandResult(
  argv: readonly string[],
  options: CommandOptions,
): Promise<CappedCommandResult> {
  const child = spawnCommand(argv, options);
  if (child === undefined) return "not_started";
  const { promise: stopped, resolve } = Promise.withResolvers<"stopped">();
  const stop = () => {
    killProcessGroup(child.pid);
    resolve("stopped");
  };
  const timer = setTimeout(stop, options.timeoutMs);
  const untrack = options.registry?.track(stop, child.pid, {
    background: options.background === true,
  });
  options.signal?.addEventListener("abort", stop, { once: true });
  if (options.signal?.aborted === true) stop();
  try {
    return await Promise.race([readOutcome(child, options), stopped]);
  } finally {
    // `&` で起動したサーバーや見張りなどが、ここで止まる。
    // 出力の読み取りが投げたときは、コマンド自身も止める。登録を外した後に動き続けると、次の流れと同じ作業のフォルダを使うため。
    // 子を回収した後に pid が使い回される隙は、時間切れと同じく受け入れる(`claude-runner.ts` と同じ)。
    killProcessGroup(child.pid);
    clearTimeout(timer);
    untrack?.();
    options.signal?.removeEventListener("abort", stop);
  }
}

/**
 * コマンドを1回動かし、`timeoutMs` ミリ秒までに読み終えた結果を返す。
 *
 * 振る舞いは `runCommandResult` と同じで、起動できなかったときと止めたときを分けない。
 *
 * @param argv 実行するコマンドのパスか名前と、その引数。シェルを通さずに渡す。
 * @param options `runCommandResult` と同じ。
 * @returns 終わりまで読めた結果。起動できなかったとき、間に合わなかったとき、止められたとき、出力が上限を超えたときは `undefined`。
 */
export async function runCommand(
  argv: readonly string[],
  options: CommandOptions,
): Promise<CommandOutcome | undefined> {
  const result = await runCommandResult(argv, options);
  return typeof result === "string" ? undefined : result;
}
