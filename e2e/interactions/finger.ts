/** 指で画面をなぞる。Playwright のマウスは、指の動き(`pointerType` が `touch`)にならないため。 */

import type { Page } from "@playwright/test";

type Point = { readonly x: number; readonly y: number };

// 指の動きを知らせる間隔(ms)。
const STEP_MS = 12;

/**
 * 指を触れ、まっすぐ動かして離す。
 *
 * @param page `hasTouch` で開いたページ。
 * @param from 触れる所。
 * @param to 離す所。
 * @param steps 動きを分ける数。少ないほど、速く払う。
 */
export async function drawFinger(
  page: Page,
  from: Point,
  to: Point,
  steps = 16,
): Promise<void> {
  const session = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: Point) =>
    session.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at === undefined ? [] : [at],
    });
  await touch("touchStart", from);
  for (let step = 1; step <= steps; step += 1) {
    const ratio = step / steps;
    await touch("touchMove", {
      x: from.x + (to.x - from.x) * ratio,
      y: from.y + (to.y - from.y) * ratio,
    });
    await page.waitForTimeout(STEP_MS);
  }
  await touch("touchEnd");
  await session.detach();
}
