import type { Clock, CursorGuard } from "@/cli/lib/step";

/** 本物の時計とタイマー。タイマーは、プロセスの終わりを止めない。 */
export const realClock: Clock = {
  now: () => performance.now(),
  every: (ms, tick) => {
    const timer = setInterval(tick, ms);
    timer.unref();
    return () => clearInterval(timer);
  },
};

// 受けたら、カーソルを戻してから、本来の終わり方に戻すシグナル。
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/**
 * 本物の見張り。
 *
 * プロセスが終わるときと、SIGINT、SIGTERM、SIGHUP を受けたときに、`restore` を呼ぶ。
 * シグナルを受けて、ほかに扱う仕組み(更新の途中の見張りなど)がなければ、
 * 見張りを外してから、同じシグナルを自分に送り直す。シグナルでの終わり方は、変わらない。
 * ほかに扱う仕組みがあれば、`restore` を呼ぶだけで、終わらせない。
 */
export const guardCursor: CursorGuard = (restore) => {
  const handlers = new Map<NodeJS.Signals, () => void>();
  const onExit = () => restore();
  const release = () => {
    process.off("exit", onExit);
    for (const [signal, handler] of handlers) process.off(signal, handler);
    handlers.clear();
  };
  for (const signal of SIGNALS) {
    const handler = () => {
      restore();
      release();
      if (process.listenerCount(signal) === 0)
        process.kill(process.pid, signal);
    };
    handlers.set(signal, handler);
    process.on(signal, handler);
  }
  process.on("exit", onExit);
  return release;
};
