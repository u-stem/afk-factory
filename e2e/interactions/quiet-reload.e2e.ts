/**
 * 中身の変わらない読み直しで、画面がほとんど描き直されないことを確かめる。
 *
 * 描き直しは見た目に出ないが、5秒ごとに画面全体を組み立て直すと、その間こまが落ち、スクロールが引っかかる。
 * 決まりの SSOT は docs/development/frontend.md の「画面のデータ」にある。
 */

import { expect, test } from "@e2e/fixtures";
import { showcasePath } from "@e2e/server-handoff";

declare global {
  interface Window {
    drawnComponents: number;
  }
}

// 1回の読み直しで、描き直してよい部品の数。ルーターの内側と、読み直しの帯の分である。枠の全体を描き直すと、600を超える。
const QUIET_MAX = 150;

// 変わりのない読み直しを、1回つかまえるまで待つ時間。
// サーバーは30秒ごとにログインを確かめ、その前後の読み直しでは、ファクトリーの状態が変わる。遅い CI では、続けて3回の読み直しに重なる。
const QUIET_WAIT_MS = 40_000;

const FEATURES = JSON.stringify([{ field: "kind", values: ["feature"] }]);

for (const [name, template] of [
  ["the list", "/"],
  ["the list with a filter", `/?filter=${encodeURIComponent(FEATURES)}`],
  ["the description of an item", "/items/:awaiting-children"],
  ["the runs of an item", "/items/:detail/runs"],
] as const) {
  test(`a reload that brings nothing new draws almost nothing on ${name}`, async ({
    page,
  }) => {
    test.setTimeout(QUIET_WAIT_MS + 30_000);
    // React が開発者ツールに知らせる仕組みを借りて、描き直した部品を数える。
    await page.addInitScript(() => {
      type Fiber = {
        readonly tag: number;
        readonly flags: number;
        readonly alternate: Fiber | null;
        readonly child: Fiber | null;
        readonly sibling: Fiber | null;
      };
      // 関数の部品(0)、`forwardRef`(11)、`memo`(14、15)。描いた印は、いちばん下のビットである。
      const COMPONENTS = new Set([0, 11, 14, 15]);
      const count = (first: Fiber | null): number => {
        let drawn = 0;
        for (let fiber = first; fiber !== null; fiber = fiber.sibling) {
          if (COMPONENTS.has(fiber.tag) && (fiber.flags & 1) === 1) drawn += 1;
          // 前と同じ子は、描き直していないので、数えない。
          if (fiber.child !== fiber.alternate?.child) {
            drawn += count(fiber.child);
          }
        }
        return drawn;
      };
      window.drawnComponents = 0;
      Object.assign(window, {
        __REACT_DEVTOOLS_GLOBAL_HOOK__: {
          supportsFiber: true,
          inject: () => 1,
          onCommitFiberUnmount: () => undefined,
          onPostCommitFiberRoot: () => undefined,
          onCommitFiberRoot: (
            _renderer: number,
            root: { readonly current: Fiber },
          ) => {
            window.drawnComponents += count(root.current.child);
          },
        },
      });
    });
    const reload = () =>
      page.waitForResponse((response) =>
        new URL(response.url()).pathname.endsWith("/api/factory"),
      );
    await page.goto(template.includes(":") ? showcasePath(template) : template);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    // 開いた直後の描画と、1回目の読み直しは、数えない。
    await reload();
    await page.waitForTimeout(1000);
    // 数える仕組みが動いていなければ、下の確かめは、いつも通ってしまう。
    expect(await page.evaluate(() => window.drawnComponents)).toBeGreaterThan(
      QUIET_MAX,
    );

    // 分の変わり目には、時刻の文を描き直す。ファクトリーの状態が変わったときも描き直す。重なったときは、次の読み直しで数え直す。
    await expect(async () => {
      await page.evaluate(() => {
        window.drawnComponents = 0;
      });
      await reload();
      await page.waitForTimeout(1000);
      expect(await page.evaluate(() => window.drawnComponents)).toBeLessThan(
        QUIET_MAX,
      );
    }).toPass({ timeout: QUIET_WAIT_MS });
  });
}
