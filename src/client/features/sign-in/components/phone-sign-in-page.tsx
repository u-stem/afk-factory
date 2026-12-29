import { SmartphoneIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { StatusPage } from "@/client/components/status-page";
import { Button } from "@/client/components/ui/button";
import {
  askForRegistration,
  collectKey,
  type PhoneRequest,
  takeOverKey,
} from "@/client/features/sign-in/api/phone-sign-in-api";
import {
  PHONE_SIGN_IN_TEXTS,
  type PhoneSignInScene,
} from "@/client/features/sign-in/lib/phone-sign-in";
import { accessKeyStore } from "@/client/lib/access-key";
import { focusMainHeading, MAIN_CONTENT_ID } from "@/client/lib/main-content";
import { deviceNameOf } from "@/client/lib/phone-entry";

// 許可した後、画面が替わるまでの待ちを短くする。
const COLLECT_INTERVAL_MS = 2000;

type State =
  | { readonly scene: "waiting"; readonly request: PhoneRequest }
  | { readonly scene: Exclude<PhoneSignInScene, "waiting"> };

// 許可されるまで聞き続ける。許可されたら、鍵を残し、読み込み直してアプリを出す。
function useCollect(
  request: PhoneRequest | undefined,
  onEnded: () => void,
): void {
  useEffect(() => {
    if (request === undefined) return;
    let stopped = false;
    let timer: number | undefined;
    const ask = async () => {
      const outcome = await collectKey(request);
      if (stopped) return;
      if (outcome.kind === "ok") {
        accessKeyStore.save(outcome.key);
        window.location.reload();
      } else if (outcome.kind === "ended") {
        onEnded();
      } else {
        timer = window.setTimeout(() => void ask(), COLLECT_INTERVAL_MS);
      }
    };
    timer = window.setTimeout(() => void ask(), COLLECT_INTERVAL_MS);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [request, onEnded]);
}

// 引き継げる登録があれば、鍵を残す。残せなければ、読み込み直しても同じ画面に戻るので、引き継がない。
async function takeOver(): Promise<boolean> {
  const key = await takeOverKey();
  if (key === null) return false;
  accessKeyStore.save(key);
  return accessKeyStore.read() === key;
}

/**
 * 登録していないデバイスに、アプリの代わりに出す画面。
 *
 * Safari で登録した後にホーム画面に足したアプリなら、その登録を引き継いで、何も出さずにアプリへ替わる。
 * 引き継ぐものがなければ、すぐ登録を求め、番号を出す。Mac の画面で同じ番号を許可すると、押さずにアプリへ替わる。
 * 鍵も番号も、人に打たせない。ルーターの外に出すので、リンクは置かない。
 */
export function PhoneSignInPage() {
  const [state, setState] = useState<State>();
  const [attempt, setAttempt] = useState(0);
  const [end] = useState(() => () => setState({ scene: "ended" }));
  useCollect(state?.scene === "waiting" ? state.request : undefined, end);

  useEffect(() => {
    let stale = false;
    const start = async () => {
      if (await takeOver()) {
        window.location.reload();
        return;
      }
      if (stale) return;
      const asked = await askForRegistration(deviceNameOf(navigator));
      if (stale) return;
      setState(
        typeof asked === "string"
          ? { scene: asked }
          : { scene: "waiting", request: asked },
      );
    };
    void start();
    return () => {
      stale = true;
    };
  }, [attempt]);

  const scene = state?.scene;
  // 場面が替わったら、見出しへ移して、今の様子を伝える。
  useEffect(() => {
    if (scene !== undefined) focusMainHeading();
  }, [scene]);

  // 答えが届くまでは、何も出さない。登録できない画面を、一瞬だけ出さないためである。
  if (state === undefined) return null;
  const { title, description } = PHONE_SIGN_IN_TEXTS[state.scene];
  return (
    <main
      id={MAIN_CONTENT_ID}
      className="flex min-h-svh flex-col bg-background"
    >
      <StatusPage
        icon={<SmartphoneIcon />}
        title={title}
        figure={
          state.scene === "waiting" && (
            <p className="mt-4 -mr-[0.14em] text-6xl leading-tight font-semibold tracking-[0.14em] tabular-nums">
              {state.request.number}
            </p>
          )
        }
        description={description}
        actions={
          state.scene === "waiting" ? undefined : (
            <Button
              type="button"
              variant="outline"
              onClick={() => setAttempt((count) => count + 1)}
            >
              もう一度試す
            </Button>
          )
        }
      />
    </main>
  );
}
