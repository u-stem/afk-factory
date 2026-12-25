import { isOneOf } from "@/server/domain/is-one-of";

/** サーバーを止める側が、止める前に残す印の種類。`update` は更新、`manual` は人の操作。 */
export const STOP_MARKERS = ["update", "manual"] as const;

// 止める印の種類の1つ。
type StopMarker = (typeof STOP_MARKERS)[number];

/** `afkctl` が、サーバーを止める前に残す印。 */
export type StopMark = {
  /** 止める相手のサーバーの pid。 */
  readonly pid: number;
  readonly by: StopMarker;
  /** 印を置いた時刻。止める操作の直前である。 */
  readonly at: Date;
  /** 止めた後に、サーバーが終わったことを確かめたか。 */
  readonly confirmed: boolean;
};

/** サーバーが、後始末をしてから終わる合図。DB に残るので、名前を変えると、前の行の終わり方は不明になる。 */
export const SERVER_STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** サーバーが、後始末をしてから終わる合図の1つ。 */
export type ServerStopSignal = (typeof SERVER_STOP_SIGNALS)[number];

/**
 * 文字列が、サーバーが受ける合図の名前か。
 *
 * @param value 確かめる値。
 */
export function isServerStopSignal(value: unknown): value is ServerStopSignal {
  return isOneOf(SERVER_STOP_SIGNALS, value);
}

/**
 * サーバーが起動した理由。DB に残る。
 *
 * - `update`: 更新による再起動
 * - `manual`: 人が止めたか、起こし直した
 * - `unexpected`: 前のサーバーが、予期せず止まった
 * - `unknown`: 決める材料がない
 */
export type ServerStartReason = StopMarker | "unexpected" | "unknown";

/** 1つ前に起動したサーバーの記録。 */
export type PreviousServerStart = {
  readonly pid: number;
  readonly startedAt: Date;
  /** サーバーが自分で書いた、終わりの記録。書かずに終わったら null。 */
  readonly end: {
    readonly at: Date;
    /** 受けた合図。知らない名前なら null。 */
    readonly by: ServerStopSignal | null;
  } | null;
};

// 合図で終わったサーバーに使う印の、古さの上限。止める操作は、印を置いた直後に合図を送る。
// これより古い印は、合図を送らずに終わった操作の残りで、後から来た合図(ログアウトなど)とは関係がない。
const MARK_VALID_MS = 2 * 60 * 1000;

function signalReason(
  end: NonNullable<PreviousServerStart["end"]>,
  marks: readonly StopMark[],
): ServerStartReason {
  switch (end.by) {
    // 端末の Ctrl-C と、端末を閉じたこと。
    case "SIGINT":
    case "SIGHUP":
      return "manual";
    // launchd も、ログアウトも、この合図を送る。だれが止めたかは、印だけが伝える。
    case "SIGTERM": {
      const mark = marks.find(({ at }) => {
        const age = end.at.getTime() - at.getTime();
        return age >= 0 && age <= MARK_VALID_MS;
      });
      return mark?.by ?? "unknown";
    }
    case null:
      return "unknown";
  }
}

/**
 * サーバーが起動した理由を、1つ前のサーバーの記録と、止める印から決める。
 *
 * 終わりの記録がないサーバーは、予期せず止まったものとする。
 * ただし、止める操作が終わったことを確かめた印(`confirmed`)があれば、合図に答えずに強制終了されたものなので、印のとおりにする。
 *
 * @param previous 1つ前のサーバーの記録。なければ null。
 * @param marks 残っている印。pid と時刻の合わないものは、ないものとして扱う。
 * @returns 起動した理由。
 */
export function serverStartReason(
  previous: PreviousServerStart | null,
  marks: readonly StopMark[],
): ServerStartReason {
  if (previous === null) return "unknown";
  // 起動より前の印は、同じ pid を使っていた、別のサーバーのものである。
  const own = marks.filter(
    ({ pid, at }) =>
      pid === previous.pid && at.getTime() >= previous.startedAt.getTime(),
  );
  if (previous.end !== null) return signalReason(previous.end, own);
  return own.find(({ confirmed }) => confirmed)?.by ?? "unexpected";
}
