import { describe, expect, test } from "bun:test";

import { AUTO_REPLY_MARKER } from "@/server/domain/github-comment";
import type { IssueDeclineReason } from "@/server/domain/issue-intake";
import {
  addedNoticeText,
  declineNoticeText,
} from "@/server/domain/issue-notice";
import {
  DESCRIPTION_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from "@/server/domain/work-item";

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

const REASONS_WITH_NOTICE = [
  "edited_by_other",
  "edited_just_before",
  "retitled_by_other",
  "retitled_just_before",
  "unverifiable",
  "title_empty",
  "title_too_long",
  "body_too_long",
] as const satisfies readonly IssueDeclineReason[];

describe("declineNoticeText", () => {
  test.each(REASONS_WITH_NOTICE)(
    "starts with the marker of the replies of the factory (%s)",
    (reason) => {
      expect(
        declineNoticeText(reason)?.startsWith(`${AUTO_REPLY_MARKER}\n`),
      ).toBe(true);
    },
  );

  test.each(REASONS_WITH_NOTICE)(
    "tells that the Issue was not added (%s)",
    (reason) => {
      expect(declineNoticeText(reason)).toContain(
        "この Issue を作業項目として足しませんでした",
      );
    },
  );

  test.each(REASONS_WITH_NOTICE)("tells how to try again (%s)", (reason) => {
    expect(declineNoticeText(reason)).toContain(
      "ラベルをいったん外して、付け直してください",
    );
  });

  test.each(REASONS_WITH_NOTICE)(
    "does not tell where the factory runs (%s)",
    (reason) => {
      expect(declineNoticeText(reason)).not.toMatch(/https?:|localhost|#/);
    },
  );

  test.each(["label_missing", "labeled_by_other"] as const)(
    "writes nothing for a reason that is not about the label of the viewer (%s)",
    (reason) => {
      expect(declineNoticeText(reason)).toBeUndefined();
    },
  );

  test.each(["edited_by_other", "retitled_by_other"] as const)(
    "asks to read the change before the label is put on again (%s)",
    (reason) => {
      expect(declineNoticeText(reason)).toContain("変わった内容を読んで");
    },
  );

  test.each(["edited_just_before", "retitled_just_before"] as const)(
    "asks to wait, to read the Issue again and then to put the label on again (%s)",
    (reason) => {
      expect(declineNoticeText(reason)).toContain(
        "少し時間を置き、Issue を開き直して内容を読んでから",
      );
    },
  );

  test.each(["edited_just_before", "retitled_just_before"] as const)(
    "tells the minutes before the label that count (%s)",
    (reason) => {
      expect(declineNoticeText(reason)).toContain("直前の10分に");
    },
  );

  test("names the limit of the title", () => {
    expect(declineNoticeText("title_too_long")).toContain(
      `${TITLE_MAX_LENGTH} 文字`,
    );
  });

  test("names the limit of the body", () => {
    expect(declineNoticeText("body_too_long")).toContain(
      `${DESCRIPTION_MAX_LENGTH} 文字`,
    );
  });

  test("asks to shorten what is too long", () => {
    expect(declineNoticeText("body_too_long")).toContain("短くしてから");
  });

  test("tells that the title is empty without the characters that are not seen", () => {
    expect(declineNoticeText("title_empty")).toContain("見えない文字を除くと");
  });

  test("asks to wait when the Issue could not be verified", () => {
    expect(declineNoticeText("unverifiable")).toContain("時間を置いてから");
  });
});
