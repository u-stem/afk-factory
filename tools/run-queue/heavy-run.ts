// 重い実行(`bun run test:parallel`、`bun run e2e`、`bun run check`)の入口が呼ぶ、順番待ち。
// 置き場の決め方、飛ばす条件、待っている間のシグナルを扱い、本体は `queue.ts` に任せる。
// 仕組みと理由は docs/development/testing.md の「重い実行の順番待ち」にある。

import { userInfo } from "node:os";
import { join } from "node:path";

import { decideQueueUse, DIR_ENV, HELD_ENV } from "./policy";
import { acquireLock, type Lease } from "./queue";

// 待っている間に止められたときの、シェルの慣例の終了コード(128 + シグナルの番号)。
const SIGNAL_EXIT_CODES = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

const NO_LEASE: Lease = { release: () => {} };

export type EnterOptions = {
  /** 持ち主の記録に出す、実行の名前。 */
  readonly label: string;
  /** 並ぶ列。同じ列の実行だけを待つ。省くと、テスト全体の列。 */
  readonly lane?: "check";
  /** 持ち主の記録に出す、作業の場所。既定は今のフォルダ。 */
  readonly cwd?: string;
  /** 環境変数。既定は `process.env`。 */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /** 鍵の置き場。既定は、環境変数 `AFKTORY_RUN_QUEUE_DIR` か、共用の一時フォルダの下。 */
  readonly dir?: string;
  /** 鍵を取りに行く間隔(ミリ秒)。 */
  readonly pollMs?: number;
  /** 画面に出す1行を受け取る。既定は stderr。 */
  readonly log?: (line: string) => void;
};

/**
 * 鍵の置き場の既定。利用者ごとに1つで、作業のフォルダによらない。
 *
 * ホームの中には置かない。ファクトリーの囲い(`requires` の `confinement`)の中で動く実行では、ホームが作業ごとに違うため。
 * `os.tmpdir()` も使わない。起動のしかたで `TMPDIR` が変わり、別の鍵になるため。
 *
 * @returns どの作業のフォルダ(worktree)からも、同じパスになる。
 */
function defaultDir(): string {
  return `/tmp/afktory-run-queue-${userInfo().uid}`;
}

/**
 * 重い実行を始める前に呼ぶ。マシン全体で、同時に進む重い実行を、列ごとに1つにする。
 *
 * 飛ばす条件は、環境変数 `AFKTORY_SKIP_RUN_QUEUE`、`CI`、親が同じ鍵を持つことである。
 * 待っている間に Ctrl-C などで止められたら、札を片付けて、シグナルの慣例の終了コードで終わる。
 * 鍵を取った後は、子のプロセスへ `AFKTORY_RUN_QUEUE_HELD` を渡す。子は、同じ鍵を取り直さない。
 * 置き場が使えないなど、待つ仕組みが働かないときは、警告を出して、待たずに進める。
 *
 * @param options - 実行の名前と、置き場などの指定。
 * @returns 取った鍵。実行が終わるとき(失敗も含む)に `release` を呼ぶ。
 */
export async function enterHeavyRun(options: EnterOptions): Promise<Lease> {
  const {
    label,
    cwd = process.cwd(),
    env = process.env,
    pollMs,
    log = (line: string) => console.error(line),
  } = options;
  // 列ごとに、鍵と札の置き場を分ける。
  const dir = join(
    options.dir ?? env[DIR_ENV] ?? defaultDir(),
    options.lane ?? "",
  );
  const lockPath = join(dir, "lock");
  if (decideQueueUse(env, lockPath) !== "queue") return NO_LEASE;

  const controller = new AbortController();
  let received: (typeof SIGNALS)[number] | undefined;
  const listeners = SIGNALS.map((signal) => {
    const listener = () => {
      received ??= signal;
      controller.abort();
    };
    process.on(signal, listener);
    return { signal, listener };
  });

  let lease: Lease;
  try {
    lease = await acquireLock({
      dir,
      label,
      cwd,
      pollMs,
      signal: controller.signal,
      log,
    });
  } catch (error) {
    if (received !== undefined) process.exit(SIGNAL_EXIT_CODES[received]);
    // 順番待ちの失敗で、本来の作業まで止めない。待たずに進める。
    const reason = error instanceof Error ? error.message : String(error);
    log(`[run-queue] Skipping the queue: ${reason}`);
    return NO_LEASE;
  } finally {
    for (const { signal, listener } of listeners) process.off(signal, listener);
  }

  // 外側の実行が渡した値があれば、返すときに戻す。
  const previous = process.env[HELD_ENV];
  process.env[HELD_ENV] = lockPath;
  return {
    release: () => {
      if (previous === undefined) delete process.env[HELD_ENV];
      else process.env[HELD_ENV] = previous;
      lease.release();
    },
  };
}
