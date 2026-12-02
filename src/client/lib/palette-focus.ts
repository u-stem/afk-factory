import { movedToAnotherScreen } from "@/client/lib/arrival-focus";

/**
 * コマンドパレットが閉じ終えた後に、フォーカスをどうするか。
 *
 * `keep` は動かさない。`restore` は開く前の要素へ戻す。`wait` は選んだコマンドが終わるのを待ってから、もう一度決める。
 */
type PaletteCloseFocus = "keep" | "restore" | "wait";

/**
 * コマンドパレットが閉じ終えた後に、開く前の要素へフォーカスを戻すかを決める。
 *
 * 選んだコマンドが終わる前に決めると、後から画面を移るコマンド(消してから一覧へ移るなど)でも、一度、開く前の要素へ戻してしまう。
 * そこで、コマンドが動いている間は待ち、終わってから決め直す。
 *
 * @param state.reopened 閉じ終えた後、決める前に開き直したか。フォーカスは開き直したパレットにある。
 * @param state.commandRunning 選んだコマンドが、まだ終わっていないか。
 * @param state.restoreRequested 閉じたときに、戻すよう求められたか。ほかの部品がフォーカスを受け取るときは、求めない。
 * @param state.openedPath 開いたときのパス。
 * @param state.currentPath 決めるときのパス。
 * @returns 開き直していれば `keep`。コマンドが動いていれば `wait`。
 *   戻すよう求められていて、別の画面へ移っていなければ(`movedToAnotherScreen`)`restore`。ほかは `keep`。
 */
export function decidePaletteCloseFocus(state: {
  reopened: boolean;
  commandRunning: boolean;
  restoreRequested: boolean;
  openedPath: string;
  currentPath: string;
}): PaletteCloseFocus {
  if (state.reopened) return "keep";
  if (state.commandRunning) return "wait";
  if (!state.restoreRequested) return "keep";
  return movedToAnotherScreen(state.openedPath, state.currentPath)
    ? "keep"
    : "restore";
}
