import { expect, test } from "bun:test";

import { intentPreload } from "@/client/lib/intent-preload";

const SLOW = { readsAhead: true, isActive: false, onPhone: false };

test("reads a slow screen when its link is pointed at", () => {
  expect(intentPreload(SLOW)).toBe("intent");
});

test.each([
  ["a quick screen", { ...SLOW, readsAhead: false }],
  ["the screen that is open", { ...SLOW, isActive: true }],
  // 触れたときに読み始めると、その答えが届くまで、移れなくなる。
  ["a slow screen on a device", { ...SLOW, onPhone: true }],
])("does not read %s", (_case, link) => {
  expect(intentPreload(link)).toBe(false);
});
