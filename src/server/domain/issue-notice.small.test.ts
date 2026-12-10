import { describe, expect, test } from "bun:test";

import { AUTO_REPLY_MARKER } from "@/server/domain/github-comment";
import { addedNoticeText } from "@/server/domain/issue-notice";

describe("addedNoticeText", () => {
  test("starts with the marker of the replies of the factory", () => {
    expect(addedNoticeText(27).startsWith(`${AUTO_REPLY_MARKER}\n`)).toBe(true);
  });

  test("tells the number of the work item", () => {
    expect(addedNoticeText(27)).toContain("作業項目 27 として");
  });

  test("does not write the number with a hash that GitHub would link", () => {
    expect(addedNoticeText(27)).not.toContain("#");
  });

  test("tells that later edits of the Issue are not picked up", () => {
    expect(addedNoticeText(27)).toContain("作業項目には反映しません");
  });

  test("does not tell where the factory runs", () => {
    expect(addedNoticeText(27)).not.toMatch(/https?:|localhost/);
  });
});
