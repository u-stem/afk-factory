import { m, type MotionStyle } from "motion/react";

import { ICON_SPRING } from "@/client/lib/motion";

// 形は lucide の robot-arm(ISC ライセンス)から取った。動かせるよう、腕と2つの爪の部品に分けてある。
// 上の爪と下の爪は、元の1本の線を、それぞれ根元(14,7)から描き直したもの。

// 腕は、関節(6,7)を中心に回る。爪は、腕の先の根元(14,7)を中心に回る。
// motion は `transformOrigin` を上書きするので、原点は `originX` と `originY` で渡す。
// 基準を `view-box` にして、値を viewBox(24×24)に対する割合にする。
const VIEW_SIZE = 24;
const ARM_ORIGIN: MotionStyle = {
  transformBox: "view-box",
  originX: 6 / VIEW_SIZE,
  originY: 7 / VIEW_SIZE,
};
const JAW_ORIGIN: MotionStyle = {
  transformBox: "view-box",
  originX: 14 / VIEW_SIZE,
  originY: 7 / VIEW_SIZE,
};

// 切: 腕が下がり、爪が開いている。入: 腕が水平で、爪が少し閉じている(つかんだ形)。
const POSES = {
  off: { arm: 24, upperJaw: -10, lowerJaw: 10 },
  on: { arm: 0, upperJaw: 8, lowerJaw: -8 },
} as const;

// 爪は、腕が持ち上がってから遅れて閉じる。
const JAW_DELAY_S = 0.08;

/**
 * 「自動で進める」のロボットアームのアイコン。入のときは腕が水平で爪が閉じ、切のときは腕が下がって爪が開く。
 *
 * 状態が変わったときだけ動く。最初の描画では動かさず、その姿勢で現れる。
 *
 * @param on 入のとき true。
 * @param reduceMotion 動きを減らす設定のとき true。腕と爪は、動かさずに姿勢へ移る。
 */
export function RobotArmIcon({
  on,
  reduceMotion,
}: {
  on: boolean;
  reduceMotion: boolean;
}) {
  const pose = on ? POSES.on : POSES.off;
  const arm = reduceMotion ? { duration: 0 } : ICON_SPRING;
  const jaw = reduceMotion
    ? { duration: 0 }
    : { ...ICON_SPRING, delay: JAW_DELAY_S };

  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3.486 21h10" />
      <path d="M5 21V8.732" />
      <path d="M12 21 7.5 8.322" />
      <circle cx="6" cy="7" r="2" />
      <m.g
        style={ARM_ORIGIN}
        initial={false}
        animate={{ rotate: pose.arm }}
        transition={arm}
      >
        <path d="M8 7h6" />
        <m.path
          d="m14 7 1.75-3.767a.5.5 0 0 1 .662-.172L20 5.005"
          style={JAW_ORIGIN}
          initial={false}
          animate={{ rotate: pose.upperJaw }}
          transition={jaw}
        />
        <m.path
          d="M14 7l1.75 3.77a.5.5 0 0 0 .662.172L20 8.998"
          style={JAW_ORIGIN}
          initial={false}
          animate={{ rotate: pose.lowerJaw }}
          transition={jaw}
        />
      </m.g>
    </svg>
  );
}
