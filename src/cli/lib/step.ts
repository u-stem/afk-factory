import { valueAt } from "@/cli/lib/array";
import type { Style } from "@/cli/lib/style";
import { displayWidth, truncate } from "@/cli/lib/text";

/**
 * 待つ間の1行の描き方。
 *
 * - `spinner`: 標準出力と標準エラーが端末で、動きを止める設定がない。その場で書き換える
 * - `static`: 標準出力は端末だが、書き換えない。段階ごとに、始めと終わりを1行ずつ出す
 * - `plain`: 標準出力が端末でない。印を付けず、今までの文をそのまま出す
 */
const STEP_MODES = ["spinner", "static", "plain"] as const;

/** 待つ間の1行の描き方。 */
export type StepMode = (typeof STEP_MODES)[number];

/** 時計とタイマー。`main.ts` が本物を渡し、テストは偽物を渡す。 */
export type Clock = {
  /** 単調に進む時刻(ミリ秒)。 */
  readonly now: () => number;
  /** `ms` ごとに `tick` を呼ぶ。止める関数を返す。タイマーは、プロセスの終わりを止めない。 */
  readonly every: (ms: number, tick: () => void) => () => void;
};

/**
 * カーソルを隠している間の見張り。
 *
 * 渡した `restore` を、プロセスが終わるときと、SIGINT、SIGTERM、SIGHUP を受けたときに呼ぶ。
 * 返す関数で、見張りをやめる。
 * ほかにシグナルを扱う仕組みがなければ、`restore` の後で、シグナルの本来の終わり方に戻す。
 */
export type CursorGuard = (restore: () => void) => () => void;

/** 待つ間の1行。終わらせたら、以後の呼び出しは何もしない。 */
export type Step = {
  /** 終わった行を、静かに残す。`text` を省けば、始めの文を残す。 */
  readonly done: (text?: string) => void;
  /** 失敗した行を残す。`text` を省けば、始めの文を残す。 */
  readonly fail: (text?: string) => void;
  /** 何も残さずに終える。 */
  readonly clear: () => void;
};

/** `step` に渡すオプション。 */
export type StepOptions = {
  /** `plain` のとき、始めに出す1行。省けば、何も出さない。 */
  readonly plain?: string | undefined;
  /** 行の頭の字下げ。`plain` では使わない。 */
  readonly indent?: string | undefined;
  /**
   * その場で書き換えられるときだけ描くか。真なら、`static` でも何も出さない。
   * 標準出力に、結果の行のほかを残さないコマンドが使う。
   */
  readonly liveOnly?: boolean | undefined;
};

/** 標準出力と標準エラーへの書き込み口と、待つ間の1行。 */
export type Screen = {
  /** 待つ間の1行を始める。 */
  readonly step: (doing: string, options?: StepOptions) => Step;
  /** 標準出力に書く。描いている間は、消してから書き、また描く。 */
  readonly out: (text: string) => void;
  /** 標準エラーに書く。描いている間は、消してから書き、また描く。 */
  readonly err: (text: string) => void;
  /** 描いているものを消して、カーソルを戻す。質問の前と、例外で終わるときに呼ぶ。 */
  readonly close: () => void;
};

/** `createScreen` が受けるもの。 */
export type ScreenOptions = {
  readonly mode: StepMode;
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
  /** 描く行を収める桁数を返す。描くたびに読む。端末の幅が変わっても、追えるようにする。分からなければ undefined(切らない)。 */
  readonly width: () => number | undefined;
  readonly clock: Clock;
  readonly guard: CursorGuard;
  /** 標準出力の装飾。残る行に使う。 */
  readonly style: Style;
  /** 標準エラーの装飾。描く行に使う。 */
  readonly errStyle: Style;
};

// コマの並びと、切り替える間隔(ミリ秒)。
const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;
const FRAME_MS = 80;

// 始まって、これだけたつまでは描かない(ミリ秒)。すぐ終わる処理で、ちらつかせないため。
const DRAW_AFTER_MS = 150;

// 経過を添え始める長さ(ミリ秒)。
const SHOW_ELAPSED_MS = 1000;

const ERASE_LINE = "\r\u001b[2K";
const HIDE_CURSOR = "\u001b[?25l";
const SHOW_CURSOR = "\u001b[?25h";

function nonEmpty(value: string | undefined): boolean {
  return value !== undefined && value !== "";
}

/**
 * 待つ間の1行の描き方を決める。
 *
 * 標準出力が端末でなければ、今までの文をそのまま出す(`plain`)。
 * 標準出力が端末でも、標準エラーが端末でないとき、`TERM=dumb` のとき、`CI` が空でないときは、書き換えない。
 * 環境変数 `AFK_FACTORY_NO_MOTION` が空でないときも、書き換えない。画面の読み上げソフトが、コマの書き換えを読み上げないようにする。
 *
 * @param io 出力先が端末か、環境変数。
 */
export function stepMode(io: {
  readonly outIsTty: boolean;
  readonly errIsTty: boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
}): StepMode {
  if (!io.outIsTty) return "plain";
  const { env } = io;
  const still =
    !io.errIsTty ||
    env["TERM"] === "dumb" ||
    nonEmpty(env["CI"]) ||
    nonEmpty(env["AFK_FACTORY_NO_MOTION"]);
  return still ? "static" : "spinner";
}

function minutesText(seconds: number): string {
  return `${Math.floor(seconds / 60)}分${seconds % 60}秒`;
}

/**
 * 待っている間に添える経過。秒に切り捨て、1分を超えたら分と秒で書く。
 *
 * @param ms 経過(ミリ秒)。
 */
export function liveElapsed(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return seconds < 60 ? `${seconds}秒` : minutesText(seconds);
}

/**
 * 終わった行に添える経過。1分までは小数1桁の秒、超えたら分と秒で書く。
 *
 * @param ms 経過(ミリ秒)。
 */
export function doneElapsed(ms: number): string {
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}秒`;
  return minutesText(Math.floor(ms / 1000));
}

// 書いている途中の、待つ間の1行。
type Active = {
  readonly doing: string;
  readonly indent: string;
  readonly startedAt: number;
  finished: boolean;
};

/**
 * 標準出力と標準エラーへの書き込み口を作る。待つ間の1行の描き方も、ここが持つ。
 *
 * コマは標準エラーに、残る行は標準出力に書く。
 * 描いている間に、ほかの行を書くときは、先に消してから書き、また描く。
 * カーソルは、描く間だけ隠す。終わる、例外、シグナルのどれでも、戻す。
 *
 * @param options 描き方と、出力先と、時計。
 */
export function createScreen(options: ScreenOptions): Screen {
  const { mode, clock, style, errStyle } = options;
  const stack: Active[] = [];
  let stopTicker: (() => void) | undefined;
  let stopGuard: (() => void) | undefined;
  let cursorHidden = false;
  // シグナルを受けた後は、続けて描いても、カーソルは隠さない。
  let disarmed = false;
  let lineDrawn = false;

  const erase = () => {
    if (!lineDrawn) return;
    options.err(ERASE_LINE);
    lineDrawn = false;
  };

  const showCursor = () => {
    if (!cursorHidden) return;
    options.err(SHOW_CURSOR);
    cursorHidden = false;
  };

  const draw = (active: Active) => {
    const elapsed = clock.now() - active.startedAt;
    const frame = valueAt(
      FRAMES,
      Math.floor(elapsed / FRAME_MS) % FRAMES.length,
      "⠋",
    );
    const seconds = elapsed >= SHOW_ELAPSED_MS ? liveElapsed(elapsed) : "";
    const head = `${active.indent}${frame} `;
    const tail = seconds === "" ? "" : `  ${seconds}`;
    const width = options.width();
    const room =
      width === undefined
        ? Number.POSITIVE_INFINITY
        : Math.max(1, width - 1 - displayWidth(head) - displayWidth(tail));
    const text = truncate(active.doing, room);
    if (!cursorHidden && !disarmed) {
      options.err(HIDE_CURSOR);
      cursorHidden = true;
      stopGuard ??= options.guard(() => {
        erase();
        showCursor();
        disarmed = true;
      });
    }
    options.err(
      `${ERASE_LINE}${active.indent}${errStyle.cyan(frame)} ${text}${
        seconds === "" ? "" : `  ${errStyle.dim(seconds)}`
      }`,
    );
    lineDrawn = true;
  };

  const top = (): Active | undefined => stack.at(-1);

  const redraw = () => {
    const active = top();
    if (
      active !== undefined &&
      clock.now() - active.startedAt >= DRAW_AFTER_MS
    ) {
      draw(active);
    }
  };

  const write = (target: (text: string) => void) => (text: string) => {
    erase();
    target(text);
    redraw();
  };

  // 描き終えたとき、タイマーと見張りを外し、カーソルを戻す。
  const settle = () => {
    if (stack.length > 0) return;
    stopTicker?.();
    stopTicker = undefined;
    showCursor();
    stopGuard?.();
    stopGuard = undefined;
  };

  const leave = (active: Active) => {
    active.finished = true;
    const index = stack.indexOf(active);
    if (index !== -1) stack.splice(index, 1);
    erase();
    settle();
  };

  const finish =
    (active: Active, kind: "done" | "failed") => (text?: string) => {
      if (active.finished) return;
      const elapsed = clock.now() - active.startedAt;
      leave(active);
      const sentence = text ?? active.doing;
      const took =
        mode === "spinner" && elapsed >= SHOW_ELAPSED_MS
          ? `  ${style.dim(doneElapsed(elapsed))}`
          : "";
      options.out(`${active.indent}${style.mark(kind)} ${sentence}${took}\n`);
      redraw();
    };

  const step = (doing: string, stepOptions?: StepOptions): Step => {
    if (
      mode === "plain" ||
      (mode === "static" && stepOptions?.liveOnly === true)
    ) {
      if (stepOptions?.plain !== undefined) {
        options.out(`${stepOptions.plain}\n`);
      }
      return { done: () => {}, fail: () => {}, clear: () => {} };
    }
    const active: Active = {
      doing,
      indent: stepOptions?.indent ?? "",
      startedAt: clock.now(),
      finished: false,
    };
    if (mode === "static") {
      options.out(`${active.indent}${style.mark("running")} ${doing}\n`);
    } else {
      stack.push(active);
      stopTicker ??= clock.every(FRAME_MS, () => {
        const current = top();
        if (
          current !== undefined &&
          clock.now() - current.startedAt >= DRAW_AFTER_MS
        ) {
          draw(current);
        }
      });
    }
    return {
      done: finish(active, "done"),
      fail: finish(active, "failed"),
      clear: () => {
        if (active.finished) return;
        leave(active);
        redraw();
      },
    };
  };

  return {
    step,
    out: write(options.out),
    err: write(options.err),
    close: () => {
      for (const active of stack.splice(0)) active.finished = true;
      erase();
      settle();
    },
  };
}
