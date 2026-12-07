import { RouterProvider } from "@tanstack/react-router";
import { domMax, LazyMotion, MotionConfig } from "motion/react";

import { router } from "@/client/app/router";
import { NavigationProgress } from "@/client/components/navigation-progress";

export function App() {
  return (
    // 選択の地が滑る動き(layoutId)と、行の位置の動き(layout)を使うため、domMax にする。
    // strict にして、全体を読み込む `motion.*` を使えないようにする。軽い `m.*` だけを使う。
    <LazyMotion features={domMax} strict>
      <MotionConfig reducedMotion="user">
        <RouterProvider router={router} />
        {/* 最初の読み込みでは、ルーターが何も描かない。その間も出せるよう、ルーターの外に置く。 */}
        <NavigationProgress router={router} />
      </MotionConfig>
    </LazyMotion>
  );
}
