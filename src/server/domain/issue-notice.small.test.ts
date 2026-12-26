import { describe, expect, test } from "bun:test";

import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";
import type { IssueDeclineReason } from "@/server/domain/issue-intake";
import {
  addedNoticeText,
  DECLINE_NOTICE_FRESH_MS,
  declineNoticeText,
  isNoticeExpired,
  NOTICE_EXPIRY_MS,
  shouldNoticeDecline,
} from "@/server/domain/issue-notice";
import {
  DESCRIPTION_MAX_LENGTH,
  TITLE_MAX_LENGTH,
} from "@/server/domain/work-item";

describe("addedNoticeText", () => {
  test("starts with the marker of the replies of the factory", () => {
    expect(addedNoticeText(27).startsWith(`${FACTORY_POST_MARKER}\n`)).toBe(
      true,
    );
  });

  test("tells the number of the work item", () => {
    expect(addedNoticeText(27)).toContain("作業項目 AFK-27 として");
  });

  test("does not write the number with a hash that GitHub would link", () => {
    expect(addedNoticeText(27)).not.toContain("#");
  });

  test("tells that later edits and comments are told to the user of the factory", () => {
    expect(addedNoticeText(27)).toContain(
      "\n足した後に Issue を直すかコメントを書くと、ファクトリーの利用者に知らせます。\n",
    );
  });

  test("tells that the work item is not updated by itself, on its own line at the end", () => {
    expect(
      addedNoticeText(27).endsWith("\n作業項目には自動では反映しません。"),
    ).toBe(true);
  });

  test("is the marker and three lines", () => {
    expect(addedNoticeText(27).split("\n")).toEqual([
      FACTORY_POST_MARKER,
      "AFK Factory がこの Issue を作業項目 AFK-27 として足しました。",
      "足した後に Issue を直すかコメントを書くと、ファクトリーの利用者に知らせます。",
      "作業項目には自動では反映しません。",
    ]);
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
        declineNoticeText(reason)?.startsWith(`${FACTORY_POST_MARKER}\n`),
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
      "ラベルをいったん外して付け直してください",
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
      `${TITLE_MAX_LENGTH}文字`,
    );
  });

  test("names the limit of the body", () => {
    expect(declineNoticeText("body_too_long")).toContain(
      `${DESCRIPTION_MAX_LENGTH}文字`,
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

describe("shouldNoticeDecline", () => {
  const DECIDED = new Date("2026-12-09T13:00:00.000Z");
  const fresh = (ms: number) => new Date(DECIDED.getTime() - ms);
  const base = {
    reason: "edited_by_other",
    byViewer: true,
    labeledAt: fresh(60_000),
    decidedAt: DECIDED,
  } as const;

  test("notices a reason of the label of the viewer that was put on a moment ago", () => {
    expect(shouldNoticeDecline(base)).toBe(true);
  });

  test("notices a label that was put on exactly at the limit", () => {
    expect(
      shouldNoticeDecline({
        ...base,
        labeledAt: fresh(DECLINE_NOTICE_FRESH_MS),
      }),
    ).toBe(true);
  });

  test("does not notice a label that was put on before the limit", () => {
    expect(
      shouldNoticeDecline({
        ...base,
        labeledAt: fresh(DECLINE_NOTICE_FRESH_MS + 1),
      }),
    ).toBe(false);
  });

  test("does not notice a label that is not the viewer's", () => {
    expect(shouldNoticeDecline({ ...base, byViewer: false })).toBe(false);
  });

  test("does not notice when the time of the label is not known", () => {
    expect(shouldNoticeDecline({ ...base, labeledAt: null })).toBe(false);
  });

  test("does not notice a reason that has no text", () => {
    expect(shouldNoticeDecline({ ...base, reason: "labeled_by_other" })).toBe(
      false,
    );
  });
});

describe("isNoticeExpired", () => {
  const DECIDED = new Date("2026-12-09T13:00:00.000Z");

  test("is false at the limit", () => {
    expect(
      isNoticeExpired(DECIDED, new Date(DECIDED.getTime() + NOTICE_EXPIRY_MS)),
    ).toBe(false);
  });

  test("is true after the limit", () => {
    expect(
      isNoticeExpired(
        DECIDED,
        new Date(DECIDED.getTime() + NOTICE_EXPIRY_MS + 1),
      ),
    ).toBe(true);
  });
});
