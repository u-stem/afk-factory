import type {
  AwakeMode,
  SleepGuard,
} from "@/server/application/ports/sleep-guard";
import { privateTemp } from "@/server/infrastructure/private-temp";
import { childEnv } from "@/server/infrastructure/process/child-env";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import {
  killProcessGroup,
  startCommand,
} from "@/server/infrastructure/process/spawn-command";

// `-i` は、アイドルでのスリープを防ぐ。電池で動いていても効く。
// `-s` は、システムのスリープを防ぐ。電源につながっているときだけ効くので、電池では Mac が普通にスリープし、電池を使い切らない。
const MODE_FLAGS: Record<AwakeMode, string> = {
  working: "-i",
  waiting: "-s",
};

type StartedChild = NonNullable<ReturnType<typeof startCommand>>;

/** 動いている `caffeinate` 1つ。 */
type Held = {
  readonly mode: AwakeMode;
  readonly child: StartedChild;
  /** プロセスグループごと止め、登録を外す。 */
  readonly stop: () => void;
};

function isAlive(child: StartedChild): boolean {
  return child.exitCode === null && child.signalCode === null;
}

/**
 * macOS の `caffeinate` で、スリープを防ぐ `SleepGuard` を作る。
 *
 * `caffeinate` は `-w <pid>` で、ファクトリーのプロセスに結びつける。ファクトリーが終われば、`caffeinate` も終わる。
 * 子のプロセスは、`registry` に登録する。`stopAll` で止まるので、`bun --hot` の差し替えや SIGINT でも残らない。
 * `caffeinate` を起動できなかったとき(Linux など)は、何も防がない。
 * 起動できなかったことは、記録も通知もしない。ない OS では、防げないだけでよいため。
 *
 * @param options `command` は実行する `caffeinate` のパスか名前。テストは偽のコマンドを渡す。
 *   `pid` は、`-w` で結びつけるプロセスの pid。ファクトリー自身の pid を渡す。
 *   `env` はサーバーの環境(`process.env`)。許した変数だけを子に写す。
 *   `registry` は、動いている `caffeinate` を登録する、サーバー共有の登録。
 * @returns スリープを防ぐ仕組み。
 */
export function createCaffeinateSleepGuard(options: {
  readonly command: string;
  readonly pid: number;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly registry: ProcessRegistry;
}): SleepGuard {
  let current: Held | null = null;

  function start(mode: AwakeMode): void {
    // 作業フォルダは、どこでもよい。サーバーを起動したフォルダを、子に持たせないため、一時フォルダにする。
    const child = startCommand(
      [options.command, MODE_FLAGS[mode], "-w", String(options.pid)],
      { cwd: privateTemp(), env: childEnv(options.env, {}) },
    );
    if (child === undefined) return;
    let untrack = () => {};
    // 自分で終わった `caffeinate` の登録を外す。外さないと、モードを変えるたびに、登録が溜まる。
    const release = () => {
      untrack();
      if (current?.child === child) current = null;
    };
    const stop = () => {
      // 回収した後に pid が使い回される隙は、ほかの子のプロセスと同じく受け入れる。
      killProcessGroup(child.pid);
      release();
    };
    current = { mode, child, stop };
    // 登録が閉じた後は、すぐ `stop` が呼ばれ、`current` が空に戻る。
    untrack = options.registry.track(stop, child.pid, { background: true });
    void child.exited.then(release);
  }

  return {
    hold(mode) {
      if (current !== null && isAlive(current.child) && current.mode === mode) {
        return;
      }
      const previous = current;
      current = null;
      // 新しいものを起こしてから、前のものを止める。止めてから起こすと、その間は何も防がないため。
      if (mode !== null) start(mode);
      previous?.stop();
    },
  };
}
