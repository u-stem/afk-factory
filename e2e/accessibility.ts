/**
 * 開いた画面を axe-core で調べる。
 *
 * 失敗にするのは、影響が `serious` と `critical` の違反だけである。
 * 受け入れた違反は、`ACCEPTED` に理由を添えて並べる。
 */

import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";

/** 受け入れた違反の、規則の ID。 */
const ACCEPTED: ReadonlySet<string> = new Set([
  // 横に流れるコードの枠と差分は、対応するブラウザ(Chrome)が、自分で Tab で止まり、矢印のキーで流せる。
  // 差分の枠の中にボタンがあるときは、ボタンに止まり、矢印のキーで枠が流れる。axe は、この動きを知らない。
  "scrollable-region-focusable",
]);

// 影響の大きい違反。ほかは数えない。
const BLOCKING = new Set(["serious", "critical"]);

/**
 * 開いている画面の、影響の大きい違反を集める。
 *
 * 現れる動きが終わるのを待ってから調べる。
 *
 * @param page 調べるページ。描き終えてから呼ぶ。
 * @returns 違反した要素ごとの1行。規則の ID、要素の CSS セレクター、何が足りないかを持つ。違反がなければ空。
 */
export async function findViolations(page: Page): Promise<string[]> {
  // 色は、現れる動き(不透明度)の途中だと薄く読める。終わる動きが、すべて終わるのを待つ。
  // 回り続ける動きと、スクロールの位置で進む動き(上の帯の下の線)は、待っても終わらないので、待たない。
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter(
          (animation) =>
            animation.timeline === document.timeline &&
            animation.effect?.getTiming().iterations !==
              Number.POSITIVE_INFINITY,
        )
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
  // 既定のやり方は、調べるたびに、結果をまとめるための空のページを開く。このアプリに別のオリジンの枠はないので、ページの中でまとめる。
  const { violations } = await new AxeBuilder({ page })
    .setLegacyMode()
    .options({ resultTypes: ["violations"] })
    .analyze();
  return violations
    .filter(
      (violation) =>
        BLOCKING.has(violation.impact ?? "") && !ACCEPTED.has(violation.id),
    )
    .flatMap((violation) =>
      violation.nodes.map(
        (node) =>
          `${violation.id}: ${node.target.join(" ")} (${node.failureSummary?.replaceAll("\n", " ") ?? ""})`,
      ),
    );
}
