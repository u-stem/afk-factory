import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { z } from "zod";

import type { ChildProcessSurvivors } from "@/server/application/ports/child-process-survivors";
import { killProcessGroup } from "@/server/infrastructure/process/spawn-command";

/** 起動した子の記録。子のプロセスグループの長と、それを起動したサーバーを、起動した時刻つきで持つ。 */
const recordSchema = z.object({
  pid: z.int().positive(),
  startedAt: z.string().min(1),
  owner: z.object({ pid: z.int().positive(), startedAt: z.string().min(1) }),
});

type ChildRecord = z.infer<typeof recordSchema>;

// 記録のファイルの名前。pid の数字と、拡張子だけを受ける。
const RECORD_FILE = /^(\d+)\.json$/;

// `ps` の出力の1行。pid と、起動した時刻の文字列。
const PS_LINE = /^\s*(\d+)\s+(\S.*?)\s*$/;

// `ps` の出力を、pid ごとの起動時刻の文字列に読む。
function parseStartTimes(output: string): ReadonlyMap<number, string> {
  return new Map(
    output.split("\n").flatMap((line) => {
      const match = PS_LINE.exec(line);
      return match?.[1] === undefined || match[2] === undefined
        ? []
        : [[Number(match[1]), match[2]] as const];
    }),
  );
}

// `ps` を呼ぶ引数と環境。言語で曜日が変わらないよう `LC_ALL=C` で呼ぶ。同じプロセスなら、いつ読んでも同じ文字列になる。
function psCommand(pids: readonly number[]) {
  return {
    argv: ["ps", "-o", "pid=,lstart=", "-p", pids.join(",")],
    options: {
      stdin: "ignore",
      stderr: "ignore",
      env: { PATH: process.env["PATH"], LC_ALL: "C" },
    } as const,
  };
}

/**
 * pid ごとに、OS が報告するプロセスの起動時刻の文字列を、`ps` の1回の呼び出しで読む。
 *
 * 動いていない pid は、結果に入らない。macOS と Linux(procps)の `ps -o pid=,lstart= -p <pid,...>` で確かめてある。
 * 起動のときに、記録を読む間だけ使う。呼び出しが終わるまで、サーバーの処理を止める。
 *
 * @param pids 読む pid。
 * @returns pid から起動時刻の文字列への対応。`ps` を呼べなかったときは undefined。
 */
export function readStartTimes(
  pids: readonly number[],
): ReadonlyMap<number, string> | undefined {
  if (pids.length === 0) return new Map();
  const { argv, options } = psCommand(pids);
  try {
    const result = Bun.spawnSync(argv, { ...options, stdout: "pipe" });
    return parseStartTimes(result.stdout.toString());
  } catch {
    // `ps` がない環境では、起動時刻を読めない。読めなければ、記録も止めもしない。
    return undefined;
  }
}

/**
 * `readStartTimes` と同じ読みを、サーバーの処理を止めずに行う。
 *
 * 子を起動するたびに記録する側が使う。同期で呼ぶと、子を起動するたびに処理が止まるため。
 *
 * @param pids 読む pid。
 * @returns pid から起動時刻の文字列への対応。`ps` を呼べなかったときは undefined。
 */
export async function readStartTimesAsync(
  pids: readonly number[],
): Promise<ReadonlyMap<number, string> | undefined> {
  if (pids.length === 0) return new Map();
  const { argv, options } = psCommand(pids);
  try {
    const child = Bun.spawn(argv, { ...options, stdout: "pipe" });
    return parseStartTimes(await new Response(child.stdout).text());
  } catch {
    return undefined;
  }
}

/** 起動した子の記録の置き場。 */
export type ProcessLedger = ChildProcessSurvivors & {
  /**
   * 子のプロセスグループの長を、記録する。
   *
   * 記録は、起動時刻を読んでから書くので、少し遅れる。サーバーの処理は止めない。
   * 起動時刻を読めなければ、記録しない。止めるときに、同じプロセスかを確かめられないため。
   * 書けなかったときも、子の起動は妨げない。
   *
   * @param pid `detached` で起動した子の pid。プロセスグループの ID でもある。
   * @returns 記録を消す関数。子が終わったら呼ぶ。記録を書く前に呼ぶと、書かない。
   */
  record(pid: number): () => void;
  /** 書き始めた記録が、すべて書き終わる(書かないと決まる)まで待つ。 */
  settled(): Promise<void>;
};

/**
 * 起動した子のプロセスグループを、データの置き場のフォルダに記録する、置き場を作る。
 *
 * 1つの記録は、`<pid>.json` の1ファイルである。子が終わると消す。
 * サーバーが消す前に終わると記録が残り、次の起動の `reap` が、残った子を止める。
 *
 * @param options `dir` は記録を置くフォルダ。本人だけが読み書きできる(0700 と 0600)。
 *   `self` は、このサーバーの pid。省くと `process.pid`。
 *   `startTimes`、`startTimesAsync`、`killGroup` は、テストが差し替える。
 * @returns 記録と、残った子を止める置き場。
 */
export function createProcessLedger(options: {
  readonly dir: string;
  readonly self?: number;
  readonly startTimes?: typeof readStartTimes;
  readonly startTimesAsync?: typeof readStartTimesAsync;
  readonly killGroup?: (pgid: number) => void;
}): ProcessLedger {
  const self = options.self ?? process.pid;
  const startTimes = options.startTimes ?? readStartTimes;
  const startTimesAsync = options.startTimesAsync ?? readStartTimesAsync;
  const killGroup = options.killGroup ?? killProcessGroup;
  // このサーバーの起動時刻。記録するたびに読まないよう、読めたら覚える。
  let ownStartedAt: string | undefined;
  // 書き始めて、まだ終わっていない記録。
  const inFlight = new Set<Promise<void>>();

  function recordPath(pid: number): string {
    return join(options.dir, `${pid}.json`);
  }

  function parse(path: string): ChildRecord | undefined {
    try {
      return recordSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    } catch {
      return undefined;
    }
  }

  return {
    record(pid) {
      const path = recordPath(pid);
      let forgotten = false;
      const writing = (async () => {
        const times = await startTimesAsync(
          ownStartedAt === undefined ? [pid, self] : [pid],
        );
        ownStartedAt ??= times?.get(self);
        const startedAt = times?.get(pid);
        // 待つ間に、子が終わって消す関数が呼ばれていれば、書かない。
        if (
          forgotten ||
          startedAt === undefined ||
          ownStartedAt === undefined
        ) {
          return;
        }
        try {
          mkdirSync(options.dir, { recursive: true, mode: 0o700 });
          writeFileSync(
            path,
            JSON.stringify({
              pid,
              startedAt,
              owner: { pid: self, startedAt: ownStartedAt },
            }),
            { mode: 0o600 },
          );
        } catch {
          // 書けなくても、子の起動は妨げない。残った子を止められなくなるだけである。
        }
      })();
      inFlight.add(writing);
      void writing.then(() => inFlight.delete(writing));
      return () => {
        forgotten = true;
        rmSync(path, { force: true });
      };
    },

    async settled() {
      await Promise.all(inFlight);
    },

    reap() {
      let names: string[];
      try {
        names = readdirSync(options.dir);
      } catch {
        return 0;
      }
      const files = names.flatMap((name) => {
        const match = RECORD_FILE.exec(name);
        return match?.[1] === undefined ? [] : [Number(match[1])];
      });
      const records = files.flatMap((pid) => {
        const record = parse(recordPath(pid));
        if (record === undefined || record.pid !== pid) {
          rmSync(recordPath(pid), { force: true });
          return [];
        }
        return [record];
      });
      const times = startTimes([
        ...new Set(records.flatMap((r) => [r.pid, r.owner.pid])),
      ]);
      // `ps` を呼べなければ、止めるかを決められない。記録を消さずに残し、次の起動に任せる。
      if (times === undefined) return 0;
      let reaped = 0;
      for (const record of records) {
        // ほかに動いているサーバーが起動した子は、そのサーバーのものなので、触らない。
        const ownerAlive =
          record.owner.pid !== self &&
          times.get(record.owner.pid) === record.owner.startedAt;
        if (ownerAlive) continue;
        if (
          record.pid > 1 &&
          record.pid !== self &&
          times.get(record.pid) === record.startedAt
        ) {
          killGroup(record.pid);
          reaped += 1;
        }
        rmSync(recordPath(record.pid), { force: true });
      }
      return reaped;
    },
  };
}
