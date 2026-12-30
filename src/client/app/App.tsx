import { RouterProvider } from "@tanstack/react-router";
import { domMax, LazyMotion, MotionConfig } from "motion/react";

import { FramedPage } from "@/client/app/framed-page";
import { router } from "@/client/app/router";
import { SignInGate } from "@/client/app/sign-in-gate";
import { startSignIn } from "@/client/app/start-sign-in";
import { BackCloses } from "@/client/components/back-closes";
import { BackClosesProvider } from "@/client/components/back-closes-slot";
import { Diagram } from "@/client/components/diagram";
import { DiagramProvider } from "@/client/components/diagram-slot";
import { NavigationProgress } from "@/client/components/navigation-progress";
import { PhoneModeProvider } from "@/client/components/phone-mode";
import { useAccentIcons } from "@/client/hooks/use-accent-icons";
import { isPhoneEntry } from "@/client/lib/phone-entry";

// ほかのページの `<iframe>` に埋め込まれているか。
// 埋め込まれた画面からの要求は同じオリジンになるので、重ねて押させる攻撃(クリックジャッキング)を、サーバーの検査では断れない。
// 本来は、応答のヘッダー(CSP の `frame-ancestors`)で止める。
// Bun 1.5.0 は、HTML のルートにヘッダーを付けられない(型の `BaseRouteValue` と `HTMLBundle` に口がない)ので、ここで止める。
// 画面はすべてスクリプトが描くので、埋め込む側がスクリプトを止めても、操作画面は出ない。
// 見直す時期: Bun が、HTML のルートにヘッダーを付けられるようになったとき。
const isFramed = window.top !== window.self;

// 埋め込まれた画面は操作させないので、サインインもしない。
if (!isFramed) startSignIn();

export function App() {
  useAccentIcons();

  if (isFramed) return <FramedPage />;

  return (
    // 選択の地が滑る動き(layoutId)と、行の位置の動き(layout)を使うため、domMax にする。
    // strict にして、全体を読み込む `motion.*` を使えないようにする。軽い `m.*` だけを使う。
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion="user">
        <PhoneModeProvider value={isPhoneEntry(window.location.hostname)}>
          <SignInGate>
            <DiagramProvider value={Diagram}>
              <BackClosesProvider value={BackCloses}>
                <RouterProvider router={router} />
              </BackClosesProvider>
            </DiagramProvider>
            {/* 最初の読み込みでは、ルーターが何も描かない。その間も出せるよう、ルーターの外に置く。 */}
            <NavigationProgress router={router} />
          </SignInGate>
        </PhoneModeProvider>
      </MotionConfig>
    </LazyMotion>
  );
}
