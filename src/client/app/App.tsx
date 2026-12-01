import { RouterProvider } from "@tanstack/react-router";
import { domAnimation, LazyMotion, MotionConfig } from "motion/react";
import { router } from "@/client/app/router";

export function App() {
  return (
    // strict にして、全体を読み込む `motion.*` を使えないようにする。軽い `m.*` だけを使う。
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <RouterProvider router={router} />
      </MotionConfig>
    </LazyMotion>
  );
}
