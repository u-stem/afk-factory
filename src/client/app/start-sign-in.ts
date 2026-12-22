import {
  answersWithoutKey,
  exchangeSignInCode,
} from "@/client/features/sign-in/api/sign-in-api";
import { accessKeyStore } from "@/client/lib/access-key";
import { loopbackLocation } from "@/client/lib/loopback-location";
import { bootSignIn } from "@/client/lib/sign-in-boot";
import { signInState } from "@/client/lib/sign-in-state";
import { takeSignInCode } from "@/shared/sign-in-url";

/**
 * 画面を開いたときのサインインを始める。ルーターが何かを読む前に、1回だけ呼ぶ。
 *
 * `localhost` で開いたときは、`127.0.0.1` へ移る(`loopbackLocation`)。
 * URL の番号は、すぐアドレス欄から消す。番号は1回しか使えないが、写したり残したりしないためである。
 */
export function startSignIn(): void {
  const moved = loopbackLocation(window.location.href);
  if (moved !== undefined) {
    window.location.replace(moved);
    return;
  }
  const code = takeSignInCode(window.location.hash);
  if (code !== undefined) {
    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${window.location.search}`,
    );
  }
  bootSignIn(
    {
      code,
      keys: accessKeyStore,
      exchange: exchangeSignInCode,
      answersWithoutKey,
    },
    signInState.set,
  );
}
