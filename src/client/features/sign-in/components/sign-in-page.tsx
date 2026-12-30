import { KeyRoundIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { StateSwap } from "@/client/components/state-swap";
import { StatusPage } from "@/client/components/status-page";
import { TextParts } from "@/client/components/text-parts";
import { Button } from "@/client/components/ui/button";
import { openSignInScreen } from "@/client/features/sign-in/api/sign-in-api";
import type { OpenSignInResult } from "@/client/features/sign-in/lib/open-result";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { accessKeyStore } from "@/client/lib/access-key";
import { focusMainHeading, MAIN_CONTENT_ID } from "@/client/lib/main-content";
import { code, partsKey, plain, type TextPart } from "@/client/lib/text-parts";
import { COMMAND_NAME } from "@/shared/app-name";

// 押した後に伝える文。1文を1行にする。続けて流すと、狭い幅で、コマンドの名前が途中で折れるため。
// タブは、この Mac の既定のブラウザで開く。ほかのブラウザで使う人にだけ要る手は、開いた後に添える。
const MESSAGES: Readonly<
  Record<OpenSignInResult, readonly (readonly TextPart[])[]>
> = {
  opened: [
    [plain("この画面は自動で切り替わります。")],
    [plain("別のブラウザには "), code(`${COMMAND_NAME} open --no-browser`)],
  ],
  unavailable: [
    [plain("タブを開けませんでした。")],
    [
      plain("ターミナルで "),
      code(`${COMMAND_NAME} open`),
      plain(" を実行してください。"),
    ],
  ],
  unreachable: [
    [plain("サーバーに接続できませんでした。")],
    [plain("もう一度試してください。")],
  ],
};

// ほかのタブがサインインしたら、読み込み直して、アプリを出す。
// `storage` の知らせは、同じオリジンのほかのタブとウィンドウに届く。届かなかったときのために、この画面に戻ったときも確かめる。
function useReloadWhenSignedIn() {
  useEffect(() => {
    const check = () => {
      if (accessKeyStore.read() !== null) window.location.reload();
    };
    window.addEventListener("storage", check);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("storage", check);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
}

/**
 * アクセスキーを持たないときに、アプリの代わりに出す画面。
 *
 * 「サインイン」を押すと、サーバーが、番号を添えた画面を、この Mac の既定のブラウザで開く。
 * そのタブが鍵を残したら、この画面も読み込み直して、アプリを出す。鍵を、人に入力させたり貼らせたりしない。
 * ルーターの外に出すので、リンクは置かない。
 */
export function SignInPage() {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<OpenSignInResult | undefined>();
  const slow = usePendingDelay(pending);
  useReloadWhenSignedIn();
  // アプリが途中でこの画面に替わると、フォーカスが行き場を失う。見出しへ移して、今いる画面を伝える。
  useEffect(focusMainHeading, []);

  const signIn = async () => {
    if (pending) return;
    setPending(true);
    setResult(undefined);
    setResult(await openSignInScreen());
    setPending(false);
  };

  return (
    <main
      id={MAIN_CONTENT_ID}
      className="flex min-h-svh flex-col bg-background"
    >
      <StatusPage
        icon={<KeyRoundIcon />}
        title="サインインしてください"
        description="押すと、新しいタブが開いてサインインします。"
        actions={
          <Button
            className="relative"
            aria-disabled={pending}
            onClick={() => void signIn()}
          >
            <PendingLabel pending={slow} pendingText="開いています">
              サインイン
            </PendingLabel>
          </Button>
        }
      >
        {/* 読み上げの領域は、文のない間も置いておく。後から足すと、読まれないことがある。2行分の高さを空け、文が出ても上がずれないようにする。 */}
        <div aria-live="polite" className="min-h-[3em] w-full">
          <StateSwap
            swapKey={result ?? "none"}
            as="p"
            className="text-sm text-pretty text-muted-foreground"
          >
            {result !== undefined &&
              MESSAGES[result].map((line) => (
                <span key={partsKey(line)} className="block">
                  <TextParts parts={line} />
                </span>
              ))}
          </StateSwap>
        </div>
      </StatusPage>
    </main>
  );
}
