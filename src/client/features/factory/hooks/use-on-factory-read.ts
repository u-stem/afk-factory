import { factoryAnswers } from "@/client/features/factory/lib/factory-answers";
import { useOnLoaded } from "@/client/hooks/use-on-loaded";

/**
 * ファクトリーの状態を、サーバーから読み直せるたびに、`listener` を呼ぶ。中身が前と同じでも呼ぶ。
 *
 * 押した直後に出した状態を、サーバーの状態へ戻すために使う。サーバーの状態が、押す前と同じこともあるため。
 * サーバーが答えず、最後に読めた値を出しているときは、呼ばない。
 *
 * @param listener 呼ぶ関数。読み直した状態は、もう画面に届いている。
 */
export function useOnFactoryRead(listener: () => void): void {
  useOnLoaded(() => {
    if (factoryAnswers.snapshot().failures === 0) listener();
  });
}
