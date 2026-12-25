import { z } from "zod";

import { toOneLine } from "@/cli/lib/text";
import type { ServiceHost } from "@/cli/service/host";
import { startBudget } from "@/cli/service/wait-budget";

// サーバーを止める前に置く印。サーバーが次に起動したときに、起動の理由を決めるために読む。
// サーバーのコード(`src/server/infrastructure/stop-mark.ts`)は import せず、場所と形と `by` の値を、ここに写す。
// 食い違いは、`stop-mark-parity.medium.test.ts` が見つける。

const STOP_MARKERS = ["update", "manual"] as const;

/** だれが止めるか。`update` は更新、`manual` は人の操作。 */
type StopMarker = (typeof STOP_MARKERS)[number];

const markSchema = z.object({
  pid: z.number().int().positive(),
  by: z.enum(STOP_MARKERS),
  at: z.iso.datetime(),
  confirmed: z.boolean(),
});
const fileSchema = z.object({ marks: z.array(z.unknown()) });

type StopMark = z.infer<typeof markSchema>;

// 止める操作が終わった後、サーバーのプロセスが消えるのを待つ上限(ミリ秒)。launchd は、合図の後、長くても60秒で強制終了する。
const GONE_WAIT_MS = 70_000;
const GONE_POLL_MS = 500;
const GONE_STEP_CAP_MS = GONE_POLL_MS + 5_000;

/**
 * 止める印のファイルの場所。
 *
 * @param databasePath 実体をたどった DB の場所。
 */
export function stopMarkPathOf(databasePath: string): string {
  return `${databasePath}.stop.json`;
}

// 読めないファイルと、読めない印は、ないものとして扱う。
function parseMarks(text: string | undefined): readonly StopMark[] {
  if (text === undefined) return [];
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [];
  }
  const file = fileSchema.safeParse(value);
  if (!file.success) return [];
  return file.data.marks.flatMap((entry) => {
    const mark = markSchema.safeParse(entry);
    return mark.success ? [mark.data] : [];
  });
}

// `pid` の印を `mark` に替えて書く。`mark` が undefined なら消す。
// ほかの pid の印は、確かめ終えたものだけを残す。更新を元に戻すときは2回止まり、新しい版が待ち受けの前に失敗すると、
// 次の起動が見るのは、1回目に止めた元のサーバーの印だからである。
async function replaceMark(
  host: ServiceHost,
  path: string,
  pid: number,
  mark: StopMark | undefined,
): Promise<void> {
  const others = parseMarks(await host.files.readText(path)).filter(
    (other) => other.pid !== pid && other.confirmed,
  );
  const marks = mark === undefined ? others : [...others, mark];
  if (marks.length === 0) {
    await host.files.remove(path);
    return;
  }
  await host.files.writeText(path, `${JSON.stringify({ marks })}\n`, 0o600);
}

async function waitUntilGone(host: ServiceHost, pid: number): Promise<boolean> {
  const budget = startBudget(host.now, GONE_WAIT_MS, GONE_STEP_CAP_MS);
  while (await host.isProcessAlive(pid)) {
    if (budget.exhausted()) return false;
    await host.sleep(GONE_POLL_MS);
  }
  return true;
}

// 止める相手の pid。DB の鍵の持ち主から読む。
// サービスの pid が分かっていて、持ち主と違えば、止めるのは持ち主ではないので、undefined にする。
async function targetPid(
  host: ServiceHost,
  database: string,
  servicePid: number | undefined,
): Promise<number | undefined> {
  const lock = await host.databaseLock(database);
  const pid = lock.kind === "held" ? lock.holder?.pid : undefined;
  return servicePid === undefined || servicePid === pid ? pid : undefined;
}

/**
 * サーバーを止める操作を、だれが止めたかの印で挟む。
 *
 * 止める直前に印を置き、サーバーのプロセスが終わったら、確かめた印(`confirmed`)にする。
 * 確かめた印は、サーバーが合図に答えず、終わりの記録を書かずに強制終了されたときのためにある。
 * 止める操作が失敗したか、プロセスが終わらなければ、印を消す。残すと、後の異常終了が、この操作のものに見えるため。
 * 動いているサーバーの pid が分からなければ、印を置かない。
 * 印を書けなくても、止める操作は続け、書けなかったことを1回だけ `note` で伝える。
 *
 * @param host 環境。
 * @param target `database` はサーバーが使う DB の場所。`servicePid` は launchd が答えたサービスの pid で、分からなければ undefined。`by` はだれが止めるか。
 * @param note 印を書けなかったことを伝える先。
 * @param stop 止める操作。
 * @returns 止める操作の結果。
 * @throws 止める操作が投げたもの。
 */
export async function markingStop<T>(
  host: ServiceHost,
  target: {
    readonly database: string;
    readonly servicePid: number | undefined;
    readonly by: StopMarker;
  },
  note: (text: string) => void,
  stop: () => Promise<T>,
): Promise<T> {
  let told = false;
  // 印の失敗で、止める操作を止めない。
  async function orNote<R>(action: () => Promise<R>): Promise<R | undefined> {
    try {
      return await action();
    } catch (error) {
      if (!told) {
        told = true;
        note(
          `サーバーを止めた理由を書けませんでした: ${toOneLine(String(error))}`,
        );
      }
      return undefined;
    }
  }

  const placed = await orNote(async () => {
    const pid = await targetPid(host, target.database, target.servicePid);
    if (pid === undefined) return undefined;
    // サーバーは、実体をたどった DB の隣を読む。
    const database = await host.files.realPath(target.database);
    const path = stopMarkPathOf(database ?? target.database);
    const mark: StopMark = {
      pid,
      by: target.by,
      at: new Date(host.now()).toISOString(),
      confirmed: false,
    };
    await replaceMark(host, path, pid, mark);
    return { path, mark };
  });
  if (placed === undefined) return await stop();

  const { path, mark } = placed;
  const settle = (settled: StopMark | undefined) =>
    orNote(() => replaceMark(host, path, mark.pid, settled));
  let result: T;
  try {
    result = await stop();
  } catch (error) {
    await settle(undefined);
    throw error;
  }
  const gone = await orNote(() => waitUntilGone(host, mark.pid));
  await settle(gone === true ? { ...mark, confirmed: true } : undefined);
  return result;
}
