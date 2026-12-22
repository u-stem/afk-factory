// 子孫のプロセスを控えて、残ったものを止める。
// ランナーは、テストを別のセッションで起こす(`detached: true`)。Stryker を止めても、そのグループには届かないので、pid で追う。

const SAMPLE_INTERVAL_MS = 1000;
// `ps` を読めないときに、控えを信じてよい古さの上限。これより古い pid は、別のプロセスに使い回されうる。
const TRUSTED_AGE_MS = 2 * SAMPLE_INTERVAL_MS;
// 止めたプロセスが消えるのを待つ長さの上限と、見直す間隔。
const GONE_TIMEOUT_MS = 5000;
const GONE_POLL_MS = 50;

type ProcessInfo = {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number;
  /** OS が報告する起動時刻の文字列。同じプロセスなら、いつ読んでも同じになる。 */
  readonly startedAt: string;
};

type ProcessTable = ReadonlyMap<number, ProcessInfo>;

// pid、親の pid、プロセスグループ、状態、起動時刻。
const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S.*?)\s*$/;

/**
 * 動いているプロセスの表を読む。終わって回収を待つもの(状態が Z)は、除く。
 *
 * @returns pid ごとの表。`ps` を読めなければ undefined。
 */
export async function readProcesses(): Promise<ProcessTable | undefined> {
  try {
    const child = Bun.spawn(
      ["ps", "-A", "-o", "pid=,ppid=,pgid=,stat=,lstart="],
      {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        // 言語で曜日が変わらないようにする。
        env: { PATH: process.env.PATH, LC_ALL: "C" },
      },
    );
    const output = await new Response(child.stdout).text();
    if ((await child.exited) !== 0) return undefined;
    const table = new Map<number, ProcessInfo>();
    for (const line of output.split("\n")) {
      const match = PS_LINE.exec(line);
      if (match === null) continue;
      const [, pid, ppid, pgid, state = "", startedAt = ""] = match;
      if (state.startsWith("Z")) continue;
      table.set(Number(pid), {
        pid: Number(pid),
        ppid: Number(ppid),
        pgid: Number(pgid),
        startedAt,
      });
    }
    return table.has(process.pid) ? table : undefined;
  } catch {
    return undefined;
  }
}

function signal(pid: number, name: "SIGSTOP" | "SIGKILL"): void {
  try {
    process.kill(pid, name);
  } catch {
    // 表を読んだ後に終わっていた。
  }
}

/** 子孫の控え。 */
export type DescendantWatch = {
  /**
   * 控えるのをやめ、残っている子孫をすべて止めて、消えるまで待つ。
   *
   * @returns 止めきれたか。`ps` を読めないか、時間までに消えなければ false。読めないときも、直前までに控えたものは止める。
   */
  stop(): Promise<boolean>;
};

/**
 * 子と、その子孫を止める。止めきれなければ、残りうることを stderr に出す。
 *
 * @param child 起こした子。
 * @param watch 子の子孫の控え。
 */
export async function stopTree(
  child: Bun.Subprocess,
  watch: DescendantWatch,
): Promise<void> {
  if (await watch.stop()) return;
  // `ps` を読めない環境でも、直の子だけは止める。
  child.kill("SIGKILL");
  console.error("Some processes started by this command may still be running.");
}

/**
 * このプロセスが起こした子と、その子孫を、1秒ごとに控える。
 *
 * 親が先に終わった子孫も止められるよう、pid と起動時刻で覚える。pid が使い回されても、起動時刻が違えば、別のプロセスとして外す。
 * 控えた子孫が長になったグループに残るものも、子孫とみなす。
 *
 * @param rootPid 起こした子の pid。
 * @param read プロセスの表の読み方。テストが差し替える。
 * @returns 控え。使い終えたら、必ず `stop` を呼ぶ。
 */
export function watchDescendants(
  rootPid: number,
  read: typeof readProcesses = readProcesses,
): DescendantWatch {
  let known = new Map<number, string>();
  // 控えた子孫が長になったグループ。
  let groups = new Set<number>();
  // 控えを最後に読めた時刻。
  let readAt = Number.NEGATIVE_INFINITY;

  function update(table: ProcessTable): void {
    const alive = new Map<number, string>();
    for (const [pid, startedAt] of known) {
      if (table.get(pid)?.startedAt === startedAt) alive.set(pid, startedAt);
    }
    const members = new Set([...table.values()].map((info) => info.pgid));
    // 誰も残っていないグループの番号は、使い回されうるので忘れる。
    groups = new Set([...groups].filter((pgid) => members.has(pgid)));
    let size: number;
    do {
      size = alive.size;
      for (const info of table.values()) {
        const isRoot = info.pid === rootPid && info.ppid === process.pid;
        if (isRoot || alive.has(info.ppid) || groups.has(info.pgid)) {
          alive.set(info.pid, info.startedAt);
          if (info.pid === info.pgid) groups.add(info.pgid);
        }
      }
    } while (alive.size > size);
    known = alive;
  }

  async function sample(): Promise<boolean> {
    const table = await read();
    if (table === undefined) return false;
    update(table);
    readAt = performance.now();
    return true;
  }

  // 読みを重ねない。後から始めた読みが先に終わると、古い表で上書きするため。
  let sampling: Promise<unknown> = sample();
  let busy = true;
  const settle = () => {
    busy = false;
  };
  void sampling.then(settle);
  const timer = setInterval(() => {
    if (busy) return;
    busy = true;
    sampling = sample().then(settle);
  }, SAMPLE_INTERVAL_MS);

  return {
    async stop() {
      clearInterval(timer);
      await sampling;
      // 先に、増えなくなるまで一時停止させる。動いている親を1つずつ止めると、その間に起きた子を見落とすため。
      const paused = new Set<number>();
      for (;;) {
        if (!(await sample())) {
          // 一時停止させたまま残すと、自分で終わることもできない。
          const trusted = performance.now() - readAt <= TRUSTED_AGE_MS;
          const targets = new Set([
            ...paused,
            ...(trusted ? known.keys() : []),
          ]);
          for (const pid of targets) signal(pid, "SIGKILL");
          return false;
        }
        const fresh = [...known.keys()].filter((pid) => !paused.has(pid));
        if (fresh.length === 0) break;
        for (const pid of fresh) {
          signal(pid, "SIGSTOP");
          paused.add(pid);
        }
      }
      for (const pid of known.keys()) signal(pid, "SIGKILL");
      const giveUpAt = performance.now() + GONE_TIMEOUT_MS;
      while (known.size > 0) {
        if (performance.now() >= giveUpAt) return false;
        await Bun.sleep(GONE_POLL_MS);
        if (!(await sample())) return false;
      }
      return true;
    },
  };
}
