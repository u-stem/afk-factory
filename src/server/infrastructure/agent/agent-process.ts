import type { Subprocess } from "bun";

import type {
  AgentOutcome,
  AgentRequest,
  RateLimitInfo,
} from "@/server/application/ports/agent-runner";
import { forEachLine } from "@/server/infrastructure/process/for-each-line";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { killProcessGroup } from "@/server/infrastructure/process/spawn-command";
import type { SandboxProcess } from "@/server/infrastructure/sandbox/sandbox-process";

// 失敗の説明に残す、標準エラーの末尾の長さ(文字数)。
const STDERR_LIMIT = 2000;

/** エージェントを起動できなかったこと。 */
export type StartFailure = {
  /** `sandbox_failed` は、VM か囲いを使えなかったこと。 */
  readonly kind: "error" | "sandbox_failed";
  readonly problem: string;
};

/** 起動するエージェント。`inside` は、VM の中で動かすときだけ持つ。 */
export type AgentLaunch = {
  readonly argv: readonly string[];
  readonly env: Readonly<Record<string, string>>;
  readonly cwd: string;
  readonly inside?: SandboxProcess;
};

/** 起動したエージェントと、VM の中を止める口。 */
type AgentProcess = {
  readonly child: Subprocess<"ignore" | Uint8Array, "pipe", "pipe">;
  readonly inside: SandboxProcess | undefined;
};

/** エージェントの止まり方。`decided` は、出力を見て止めたとき。`lost` は、VM の中のエージェントが、自分で終わる前に切れたとき。 */
type AgentEnding =
  | { readonly kind: "decided"; readonly outcome: AgentOutcome }
  | {
      readonly kind: "exited" | "lost";
      readonly code: number;
      readonly stderr: string;
    }
  | { readonly kind: "timed_out" }
  | { readonly kind: "stopped" };

/**
 * 出力の1行を見て決めたこと。
 *
 * - `stop`: ここで止めて、この結果にする
 * - `finish`: 結果を受けた。自分で終わるのを少しだけ待ち、終わらなければ止める。後の行で `stop` を返したときを除いて、どう終わっても、この結果にする
 */
type LineDecision =
  { readonly stop: AgentOutcome } | { readonly finish: () => AgentOutcome };

/**
 * エージェントの子プロセスを起動する。
 *
 * 止めるときに子孫ごと止められるよう、自分のプロセスグループの長として起動する(`spawn-command.ts` と同じ)。
 *
 * @param launch 起動するエージェント。
 * @returns 起動した子。作業フォルダがないときなど、起動できなければ undefined。
 */
export function startAgentProcess(
  launch: AgentLaunch,
): AgentProcess | undefined {
  const { argv, env, cwd, inside } = launch;
  // 作業フォルダが見つからないときは、Bun.spawn が同期で例外を投げる。
  try {
    const child = Bun.spawn([...argv], {
      cwd,
      detached: true,
      stdin:
        inside === undefined
          ? "ignore"
          : new TextEncoder().encode(inside.stdin),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...env },
    });
    return { child, inside };
  } catch {
    return undefined;
  }
}

// 出力の末尾だけを持ちながら、終わりまで読む。
async function readTail(
  stream: ReadableStream<Uint8Array>,
  limit: number,
): Promise<string> {
  const decoder = new TextDecoder();
  let tail = "";
  for await (const chunk of stream) {
    tail = (tail + decoder.decode(chunk, { stream: true })).slice(-limit);
  }
  return tail;
}

// VM の中を止めてから、止まり方を決める。`sbx` が終わっても、中のエージェントが自分で終わったとは限らないため。
async function settle(
  ending: AgentEnding,
  inside: SandboxProcess | undefined,
): Promise<AgentEnding> {
  const ended = (await inside?.close()) ?? true;
  return ending.kind === "exited" && !ended
    ? { ...ending, kind: "lost" }
    : ending;
}

/**
 * 起動したエージェントの出力を1行ずつ渡しながら、終わるまで見張る。
 *
 * 時間切れ、`registry` からの停止、`signal` の合図では、子をプロセスグループごと止める。
 * エージェントが自分で終わったときも、残った子孫(背景で起動したサーバーなど)をプロセスグループごと止める。
 * VM の中の起動は、どう終わっても、VM の中のプロセスを止めてから返す。続きの起動と、重ならないようにするため。
 * 結果(`finish`)を受けた後は、どう止まっても、その結果にする。ただし、後の行で `onLine` が `stop` を返したら、`stop` の結果にする。
 * `onLine` が投げた例外は、子を止めてから、そのまま外へ出す。
 *
 * @param process 起動した子と、VM の中を止める口。
 * @param options `onLine` は、標準出力の1行を見て、止めるかを決める関数。止めると決めた後と、返した後に届いた行は渡さない。
 *   `graceMs` は、`finish` を受けてから、自分で終わるのを待つミリ秒。
 *   `timeoutMs` は、諦めるまでのミリ秒。`signal` は、止める合図。
 *   `registry` があれば、動いている間の止め方を登録する。
 * @returns 止まり方。
 */
export async function superviseAgent(
  { child, inside }: AgentProcess,
  options: {
    readonly onLine: (line: string) => LineDecision | undefined;
    readonly graceMs: number;
    readonly timeoutMs: number;
    readonly signal: AbortSignal;
    readonly registry: ProcessRegistry | undefined;
  },
): Promise<AgentEnding> {
  // 止めると決めた後と、返した後に届いた行は、読み捨てる。
  let closed = false;
  const { promise: interrupted, resolve } =
    Promise.withResolvers<AgentEnding>();
  const interrupt = (ending: AgentEnding) => {
    closed = true;
    killProcessGroup(child.pid);
    // サーバーが終わるときは、下の待ちの先へ進めない。中を止めるコマンドだけは、ここで起動しておく。
    void inside?.close();
    resolve(ending);
  };
  let grace: ReturnType<typeof setTimeout> | undefined;
  let finish: (() => AgentOutcome) | undefined;
  const onLine = (line: string) => {
    if (closed) return;
    const decision = options.onLine(line);
    if (decision === undefined) return;
    if ("stop" in decision) {
      interrupt({ kind: "decided", outcome: decision.stop });
      return;
    }
    const finished = decision.finish;
    finish = finished;
    clearTimeout(grace);
    grace = setTimeout(
      () => interrupt({ kind: "decided", outcome: finished() }),
      options.graceMs,
    );
  };

  const exited = Promise.all([
    forEachLine(child.stdout, onLine),
    readTail(child.stderr, STDERR_LIMIT),
    // 子が終わったら、残った子孫を止める。子孫が出力を持ったままだと、読み終わらないため。
    // 子を回収した後に pid が使い回される隙は、`spawn-command.ts` の時間切れと同じく、受け入れる。
    // 使い回したプロセスが、同じ番号のプロセスグループの長になっていることは、まずないため。
    child.exited.then((code) => {
      killProcessGroup(child.pid);
      return code;
    }),
  ]).then(([, stderr, code]): AgentEnding => ({
    kind: "exited",
    code,
    stderr,
  }));
  const timer = setTimeout(
    () => interrupt({ kind: "timed_out" }),
    options.timeoutMs,
  );
  const untrack = options.registry?.track(
    () => interrupt({ kind: "stopped" }),
    child.pid,
  );
  // 利用者の一時停止と中止で止める。止めた流れは結果を使わないので、止まり方は `stopped` でよい。
  const onAbort = () => interrupt({ kind: "stopped" });
  options.signal.addEventListener("abort", onAbort, { once: true });
  if (options.signal.aborted) onAbort();

  try {
    const ending = await settle(
      await Promise.race([exited, interrupted]),
      inside,
    );
    // 結果を受けた後の止まり方(終わりを待つ間の時間切れなど)は、結果のとおりに扱う。
    return ending.kind !== "decided" && finish !== undefined
      ? { kind: "decided", outcome: finish() }
      : ending;
  } finally {
    closed = true;
    clearTimeout(timer);
    clearTimeout(grace);
    untrack?.();
    options.signal.removeEventListener("abort", onAbort);
    // 例外で抜けたときも、子を残さない。
    killProcessGroup(child.pid);
    await inside?.close();
  }
}

/**
 * 結果を受けずに止まったエージェントの終わり方を、起動の結果にする。
 *
 * @param name 説明の文に書く、エージェントの名前。
 * @param ending 止まり方。出力を見て止めたとき(`decided`)は、その結果をそのまま返す。
 * @param run `sessionId` と `rateLimit` は、止まるまでに知らされたもの。`durationMs` は、起動から終わりまでのミリ秒。
 *   `timeoutMs` は、この起動に渡した、諦めるまでのミリ秒。
 * @returns 起動の結果。
 */
export function endedOutcome(
  name: string,
  ending: AgentEnding,
  run: {
    readonly sessionId: string | null;
    readonly rateLimit: RateLimitInfo | null;
    readonly durationMs: number;
    readonly timeoutMs: AgentRequest["timeoutMs"];
  },
): AgentOutcome {
  if (ending.kind === "decided") return ending.outcome;
  const { timeoutMs, ...seen } = run;
  const failure = { ...seen, totalCostUsd: null };
  switch (ending.kind) {
    case "exited":
      return {
        ...failure,
        kind: "error",
        detail:
          `${name} exited with code ${ending.code} without a result\n${ending.stderr}`.trimEnd(),
      };
    case "lost":
      return {
        ...failure,
        kind: "sandbox_failed",
        detail:
          `the sandbox could not finish ${name} (code ${ending.code})\n${ending.stderr}`.trimEnd(),
      };
    case "timed_out":
      return {
        ...failure,
        kind: "timed_out",
        detail: `${name} did not finish within ${timeoutMs} ms`,
      };
    case "stopped":
      return {
        ...failure,
        kind: "error",
        detail: `${name} was stopped before it finished`,
      };
  }
}
