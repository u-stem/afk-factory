import { KeyRoundIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { PendingLabel } from "@/client/components/pending-label";
import { Phrases } from "@/client/components/phrases";
import { StateSwap } from "@/client/components/state-swap";
import { StatusPage } from "@/client/components/status-page";
import { Button } from "@/client/components/ui/button";
import {
  type OpenSignInResult,
  openSignInScreen,
} from "@/client/features/sign-in/api/sign-in-api";
import { usePendingDelay } from "@/client/hooks/use-pending-delay";
import { accessKeyStore } from "@/client/lib/access-key";
import { focusMainHeading, MAIN_CONTENT_ID } from "@/client/lib/main-content";

// 押した後に伝える文。
const MESSAGES: Readonly<Record<OpenSignInResult, string>> = {
  opened: "ブラウザに新しいタブが開きます。この画面は自動で切り替わります。",
  unavailable:
    "タブを開けませんでした。ターミナルで afkctl open を実行してください。",
  unreachable: "サーバーに接続できませんでした。もう一度お試しください。",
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
        label="アクセスキー"
        tone="accent"
        title="サインインしてください"
        description="このブラウザは、まだサインインしていません。"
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
            {result !== undefined && <Phrases text={MESSAGES[result]} />}
          </StateSwap>
        </div>
      </StatusPage>
    </main>
  );
}
