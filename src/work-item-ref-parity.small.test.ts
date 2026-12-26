// 作業項目の番号の形を、server の domain と、画面と `afkctl` の shared が、別に持つ。食い違わないことを確かめる。
import { describe, expect, test } from "bun:test";

import * as server from "@/server/domain/work-item-ref";
import * as shared from "@/shared/work-item-ref";

describe("work item references", () => {
  test("are written the same on both sides", () => {
    expect(server.workItemRef(604)).toBe(shared.workItemRef(604));
  });

  test.each(["604", "#604", "AFK-604", "afk-604", "GH-604", "604a"])(
    "are read the same on both sides (%p)",
    (text) => {
      expect(server.workItemDigits(text)).toBe(shared.workItemDigits(text));
    },
  );
});
