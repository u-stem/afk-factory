import { expect, test } from "bun:test";

import { NAV_SCREENS } from "@/client/components/nav-screens";
import { isMenuPath } from "@/client/lib/menu-screen";
import { belongsToStats } from "@/client/lib/stats-path";
import { isWorkItemsPath } from "@/client/lib/work-items-path";

// スマホの下の帯は、どの行き先でも、どれか1つの項目を選ばれた状態にする。行き先を足したら、属する項目を決める。
test("every screen of the sidebar belongs to one item of the bottom bar", () => {
  const places = Object.values(NAV_SCREENS).map(
    ({ to }) =>
      [isWorkItemsPath(to), belongsToStats(to), isMenuPath(to)].filter(Boolean)
        .length,
  );

  expect(places).toEqual(places.map(() => 1));
});
