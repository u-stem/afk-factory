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

// `ps` の出力の1行。pid、プロセスグループの ID、起動した時刻の文字列。
const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\S.*?)\s*$/;

/** `ps` が報告する、1つのプロセスの姿。 */
type ProcessInfo = {
  readonly pid: number;
  /** プロセスグループの ID。 */
  readonly pgid: number;
  /** OS が報告する起動時刻の文字列。同じプロセスなら、いつ読んでも同じになる。 */
  readonly startedAt: string;
};

/** 動いているすべてのプロセス。 */
export type ProcessTable = readonly ProcessInfo[];

// `ps` の出力を、プロセスの表に読む。サーバー自身がなければ、読めていないので undefined。
function parseProcessTable(
  output: string,
  self: number,
): ProcessTable | undefined {
  const table = output.split("\n").flatMap((line): ProcessInfo[] => {
    const match = PS_LINE.exec(line);
    return match?.[1] === undefined ||
      match[2] === undefined ||
      match[3] === undefined
      ? []
      : [
          {
            pid: Number(match[1]),
            pgid: Number(match[2]),
            startedAt: match[3],
          },
        ];
  });
  // 読めたなら、少なくともサーバー自身が載る。載らなければ、失敗した呼び出しの空の出力などである。
  return table.some((info) => info.pid === self) ? table : undefined;
}

// `ps` を呼ぶ引数と環境。言語で曜日が変わらないよう `LC_ALL=C` で呼ぶ。同じプロセスなら、いつ読んでも同じ文字列になる。
const PS_ARGV = ["ps", "-A", "-o", "pid=,pgid=,lstart="];

function psOptions() {
  return {
    stdin: "ignore",
    stderr: "ignore",
    env: { PATH: process.env["PATH"], LC_ALL: "C" },
  } as const;
}

/**
 * 動いているすべてのプロセスの、pid とプロセスグループの ID と起動時刻を、`ps` の1回の呼び出しで読む。
 *
 * macOS と Linux(procps)の `ps -A -o pid=,pgid=,lstart=` で確かめてある。
 * 終了コードが 0 でないか、出力にサーバー自身が載らなければ、読めなかったものとする。
 * 読めない呼び出しの結果を、「動いているプロセスがない」と取り違えると、残った子を、いないものとして記録を消してしまう。
 * 起動のときに、記録を読む間だけ使う。呼び出しが終わるまで、サーバーの処理を止める。
 *
 * @param self このサーバーの pid。
 * @returns プロセスの表。`ps` を呼べなかったか、読めなかったときは undefined。
 */
export function readProcessTable(self: number): ProcessTable | undefined {
  try {
    const result = Bun.spawnSync(PS_ARGV, { ...psOptions(), stdout: "pipe" });
    return result.exitCode === 0
      ? parseProcessTable(result.stdout.toString(), self)
      : undefined;
  } catch {
    // `ps` がない環境では、読めない。読めなければ、記録も止めもしない。
    return undefined;
  }
}

/**
 * `readProcessTable` と同じ読みを、サーバーの処理を止めずに行う。
 *
 * 子を起動するたびに記録する側が使う。同期で呼ぶと、子を起動するたびに処理が止まるため。
 *
 * @param self このサーバーの pid。
 * @returns プロセスの表。`ps` を呼べなかったか、読めなかったときは undefined。
 */
export async function readProcessTableAsync(
  self: number,
): Promise<ProcessTable | undefined> {
  try {
    const child = Bun.spawn(PS_ARGV, { ...psOptions(), stdout: "pipe" });
    const [output, code] = await Promise.all([
      new Response(child.stdout).text(),
      child.exited,
    ]);
    return code === 0 ? parseProcessTable(output, self) : undefined;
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

// 記録した子のプロセスグループを、止めてよいか。
// - 長の pid のプロセスが動いていて、起動時刻が記録と同じなら、止める
// - 長の pid のプロセスが動いていて、起動時刻が違えば、pid が使い回されている。別のプロセスなので、止めない
// - 長の pid のプロセスがなくても、そのプロセスグループにプロセスが残っていれば、止める
//   長が先に終わって、子孫だけが残った姿である。止めずに記録を消すと、残った子孫が、再開した実行と同じ作業のフォルダを使い続ける
//   残っているプロセスグループの ID は、そのグループが残る間、新しいプロセスの pid に使われない。同じ番号のグループは、記録した子のグループである
//   見落とすのは、長の pid が別のプロセスに使い回され、そのプロセスが別のグループを作って長が先に終わり、子孫だけが残った場合である。サーバーが止まっている間に、それが重なる確率は無視できる
function shouldKill(
  record: ChildRecord,
  leader: ProcessInfo | undefined,
  groups: ReadonlySet<number>,
): boolean {
  return leader === undefined
    ? groups.has(record.pid)
    : leader.startedAt === record.startedAt;
}

/**
 * 起動した子のプロセスグループを、データの置き場のフォルダに記録する、置き場を作る。
 *
 * 1つの記録は、`<pid>.json` の1ファイルである。子が終わると消す。
 * サーバーが消す前に終わると記録が残り、次の起動の `reap` が、残った子を止める。
 *
 * @param options `dir` は記録を置くフォルダ。本人だけが読み書きできる(0700 と 0600)。
 *   `self` は、このサーバーの pid。省くと `process.pid`。
 *   `processes`、`processesAsync`、`killGroup` は、テストが差し替える。
 * @returns 記録と、残った子を止める置き場。
 */
export function createProcessLedger(options: {
  readonly dir: string;
  readonly self?: number;
  readonly processes?: typeof readProcessTable;
  readonly processesAsync?: typeof readProcessTableAsync;
  readonly killGroup?: (pgid: number) => void;
}): ProcessLedger {
  const self = options.self ?? process.pid;
  const processes = options.processes ?? readProcessTable;
  const processesAsync = options.processesAsync ?? readProcessTableAsync;
  const killGroup = options.killGroup ?? killProcessGroup;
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
        const table = await processesAsync(self);
        const startedAt = table?.find((info) => info.pid === pid)?.startedAt;
        const ownStartedAt = table?.find(
          (info) => info.pid === self,
        )?.startedAt;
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
      const table = processes(self);
      // `ps` を読めなければ、止めるかを決められない。記録を消さずに残し、次の起動に任せる。
      if (table === undefined) return 0;
      const byPid = new Map(table.map((info) => [info.pid, info] as const));
      const groups = new Set(table.map((info) => info.pgid));
      const ownGroup = byPid.get(self)?.pgid;
      let reaped = 0;
      for (const record of records) {
        // ほかに動いているサーバーが起動した子は、そのサーバーのものなので、触らない。
        const owner = byPid.get(record.owner.pid);
        const ownerAlive =
          record.owner.pid !== self &&
          owner?.startedAt === record.owner.startedAt;
        if (ownerAlive) continue;
        if (
          record.pid > 1 &&
          record.pid !== self &&
          record.pid !== ownGroup &&
          shouldKill(record, byPid.get(record.pid), groups)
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
