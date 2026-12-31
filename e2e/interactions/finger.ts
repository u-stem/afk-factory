/** 指で画面をなぞる。Playwright のマウスは、指の動き(`pointerType` が `touch`)にならないため。 */

import type { Page } from "@playwright/test";

type Point = { readonly x: number; readonly y: number };

// 指の動きを知らせる間隔(ms)。
const STEP_MS = 12;

/**
 * 指を触れ、まっすぐ動かして離す。
 *
 * 動きの時刻は、画面の返事を待った時間ではなく、決まった間隔で渡す。本物の指の時刻も、画面が混んでいるかによらないためである。
 * 渡さないと、混んだ CI で最初の動きが遅れ、触れたまま待った指とみなされる(`pullAxis`)。
 *
 * @param page `hasTouch` で開いたページ。
 * @param from 触れる所。
 * @param to 離す所。
 * @param steps 動きを分ける数。少ないほど、速く払う。
 * @param beforeLift 動かし終えて、離す前に行うこと。引いている途中の画面を見るときに渡す。
 */
export async function drawFinger(
  page: Page,
  from: Point,
  to: Point,
  steps = 16,
  beforeLift?: () => Promise<void>,
): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const touch = (
    type: "touchStart" | "touchMove" | "touchEnd",
    timeMs: number,
    at?: Point,
  ) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at === undefined ? [] : [at],
      timestamp: timeMs / 1000,
    });
  const startedAt = Date.now();
  await touch("touchStart", startedAt, from);
  for (let step = 1; step <= steps; step += 1) {
    const ratio = step / steps;
    await touch("touchMove", startedAt + step * STEP_MS, {
      x: from.x + (to.x - from.x) * ratio,
      y: from.y + (to.y - from.y) * ratio,
    });
    await page.waitForTimeout(STEP_MS);
  }
  await beforeLift?.();
  // 離す前に待ったなら、指を止めていたことになるように、待った分も時刻に入れる。
  await touch(
    "touchEnd",
    beforeLift === undefined ? startedAt + (steps + 1) * STEP_MS : Date.now(),
  );
  await session.detach();
}
