import {
  type Clock,
  createScreen,
  type CursorGuard,
  type StepMode,
} from "@/cli/lib/step";
import { createStyle } from "@/cli/lib/style";

/**
 * 進め方を手で決める、偽の時計。
 *
 * `advance` で時刻を進めると、その間に来た `every` の呼び出しを、順に動かす。
 */
function fakeClock() {
  let time = 0;
  const timers: { ms: number; next: number; tick: () => void }[] = [];
  const clock: Clock = {
    now: () => time,
    every: (ms, tick) => {
      const timer = { ms, next: time + ms, tick };
      timers.push(timer);
      return () => {
        const index = timers.indexOf(timer);
        if (index !== -1) timers.splice(index, 1);
      };
    },
  };
  const advance = (ms: number) => {
    const target = time + ms;
    for (;;) {
      const due = timers
        .filter((timer) => timer.next <= target)
        .sort((a, b) => a.next - b.next)[0];
      if (due === undefined) break;
      time = due.next;
      due.next += due.ms;
      due.tick();
    }
    time = target;
  };
  return { clock, advance, timers };
}

/** 偽の見張り。外す関数が呼ばれた回数を数える。 */
function fakeGuard() {
  const restores: (() => void)[] = [];
  const state = { released: 0 };
  const guard: CursorGuard = (restore) => {
    restores.push(restore);
    return () => {
      state.released += 1;
    };
  };
  return { guard, restores, state };
}

/** 書かれたもの。どちらの出力かも覚える。 */
type Written = { readonly stream: "out" | "err"; readonly text: string };

/**
 * 偽の時計と見張りで、`Screen` を作る。書かれたものは、書かれた順に集める。
 *
 * @param mode 描き方。
 * @param width 描く行を収める桁数。null なら、桁数が分からない。
 * @param color 色を付けるか。
 */
export function testScreen(
  mode: StepMode,
  width: number | null = 80,
  color = false,
) {
  const widths = { current: width };
  const clocked = fakeClock();
  const guarded = fakeGuard();
  const written: Written[] = [];
  const style = createStyle(color, mode !== "plain");
  const screen = createScreen({
    mode,
    out: (text) => written.push({ stream: "out", text }),
    err: (text) => written.push({ stream: "err", text }),
    width: () => widths.current ?? undefined,
    clock: clocked.clock,
    guard: guarded.guard,
    style,
    errStyle: style,
  });
  const text = (stream: "out" | "err") =>
    written
      .filter((entry) => entry.stream === stream)
      .map((entry) => entry.text)
      .join("");
  return { screen, written, text, widths, ...clocked, ...guarded };
}
