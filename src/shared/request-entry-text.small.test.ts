import { describe, expect, test } from "bun:test";

import {
  type ChangeRequestEntryKind,
  isChangeRequestEntryKind,
  isHumanEntryKind,
} from "@/server/domain/change-request";
import {
  changeRequestWaitOf,
  COMMENT_INTAKE_NOTICES,
  commentIntakeNotice,
  hasGithubEntry,
  waitsForAutoRun,
} from "@/shared/request-entry-text";

// 時刻の書き方を、実行する場所の時間帯に頼らず決めるため。
const TOKYO = "Asia/Tokyo";

describe("hasGithubEntry", () => {
  test("is false for entries that were typed", () => {
    expect(hasGithubEntry([{ github: null }, { github: null }])).toBe(false);
  });

  test("is true when one entry came from GitHub", () => {
    expect(hasGithubEntry([{ github: null }, { github: {} }])).toBe(true);
  });

  test("is false for no entries", () => {
    expect(hasGithubEntry([])).toBe(false);
  });
});

describe("waitsForAutoRun", () => {
  test("is true for comments only while auto run is off", () => {
    expect(waitsForAutoRun([{ kind: "issue_comment" }], false)).toBe(true);
  });

  test("is false for comments only while auto run is on", () => {
    expect(waitsForAutoRun([{ kind: "issue_comment" }], true)).toBe(false);
  });

  test("is false when auto run is not known", () => {
    expect(waitsForAutoRun([{ kind: "issue_comment" }], undefined)).toBe(false);
  });

  test("is false when a typed entry is among the comments", () => {
    expect(
      waitsForAutoRun([{ kind: "issue_comment" }, { kind: "screen" }], false),
    ).toBe(false);
  });
});

describe("waitsForAutoRun against the domain", () => {
  // `shared` はサーバーの層を import できないので、種別の判断を写している。写しが食い違わないことを、すべての種別で確かめる。
  // 表の型が、種別の抜けを許さない。
  const EXPECTED: Record<ChangeRequestEntryKind, boolean> = {
    screen: false,
    conflict: false,
    auto_conflict: true,
    review_comment: true,
    review: true,
    issue_comment: true,
  };

  const KINDS = Object.keys(EXPECTED).filter(isChangeRequestEntryKind);

  test.each(KINDS)("%s waits for auto run as the table says", (kind) => {
    expect(waitsForAutoRun([{ kind }], false)).toBe(EXPECTED[kind]);
  });

  test.each(KINDS)("%s agrees with isHumanEntryKind", (kind) => {
    expect(waitsForAutoRun([{ kind }], false)).toBe(!isHumanEntryKind(kind));
  });
});

describe("changeRequestWaitOf", () => {
  const AUTO = { entries: [{ kind: "auto_conflict" }] };

  test("is nothing without a queued request", () => {
    expect(changeRequestWaitOf(null, false)).toBeUndefined();
  });

  test("waits for the resolution when a request of the factory does not start", () => {
    expect(changeRequestWaitOf({ ...AUTO, willStart: false }, true)).toBe(
      "resolution",
    );
  });

  test("waits for the resolution when it does not start and auto run is off", () => {
    expect(changeRequestWaitOf({ ...AUTO, willStart: false }, false)).toBe(
      "resolution",
    );
  });

  test("waits for nothing when a request of the factory starts", () => {
    expect(
      changeRequestWaitOf({ ...AUTO, willStart: true }, true),
    ).toBeUndefined();
  });

  test("waits for auto run when a request of comments waits while auto run is off", () => {
    expect(
      changeRequestWaitOf(
        { entries: [{ kind: "issue_comment" }], willStart: false },
        false,
      ),
    ).toBe("auto_run");
  });

  test("waits for nothing when a request of comments does not start for another reason", () => {
    expect(
      changeRequestWaitOf(
        { entries: [{ kind: "issue_comment" }], willStart: false },
        true,
      ),
    ).toBeUndefined();
  });

  test.each([
    [["conflict"]],
    [["auto_conflict", "conflict"]],
    [["auto_conflict", "screen"]],
  ])(
    "waits for nothing when a human asked for the request %p, even when it does not start",
    (kinds) => {
      expect(
        changeRequestWaitOf(
          { entries: kinds.map((kind) => ({ kind })), willStart: false },
          true,
        ),
      ).toBeUndefined();
    },
  );

  test("waits for nothing when a human asked, whatever auto run is", () => {
    expect(
      changeRequestWaitOf(
        { entries: [{ kind: "screen" }], willStart: true },
        false,
      ),
    ).toBeUndefined();
  });
});

describe("commentIntakeNotice", () => {
  const NOW = new Date("2026-12-09T09:00:00+09:00");
  const AHEAD = "2026-12-09T09:15:00+09:00";

  test.each(["paused_limit", "paused_head", "paused_overflow"] as const)(
    "tells why the receipt stopped (%s)",
    (state) => {
      expect(commentIntakeNotice(state, null, NOW, TOKYO)).toBe(
        COMMENT_INTAKE_NOTICES[state],
      );
    },
  );

  test.each(["paused_limit", "paused_head", "paused_overflow"] as const)(
    "tells why the receipt stopped even when the time to resume is known (%s)",
    (state) => {
      expect(commentIntakeNotice(state, AHEAD, NOW, TOKYO)).toBe(
        COMMENT_INTAKE_NOTICES[state],
      );
    },
  );

  test.each(["active", null, undefined] as const)(
    "tells nothing for %s without a time to resume",
    (state) => {
      expect(commentIntakeNotice(state, null, NOW, TOKYO)).toBeUndefined();
    },
  );

  test("tells the title of the wait while the receipt is active", () => {
    expect(commentIntakeNotice("active", AHEAD, NOW, TOKYO)?.title).toBe(
      "GitHub のコメントの受け取りを待っています",
    );
  });

  test("tells the time to resume, as a time only for today", () => {
    expect(commentIntakeNotice("active", AHEAD, NOW, TOKYO)?.detail).toBe(
      "GitHub への問い合わせが回数の上限に当たったためです。9:15 より後に、受け取りを再開します。",
    );
  });

  test("tells the date too when the time to resume is not today", () => {
    expect(
      commentIntakeNotice("active", "2026-12-10T00:05:00+09:00", NOW, TOKYO)
        ?.detail,
    ).toBe(
      "GitHub への問い合わせが回数の上限に当たったためです。12月10日 0:05 より後に、受け取りを再開します。",
    );
  });

  test("marks the wait as waiting", () => {
    expect(commentIntakeNotice("active", AHEAD, NOW, TOKYO)?.kind).toBe(
      "waiting",
    );
  });

  test("marks the stop as paused", () => {
    expect(commentIntakeNotice("paused_head", null, NOW, TOKYO)?.kind).toBe(
      "paused",
    );
  });

  test("tells nothing once the time to resume has come", () => {
    expect(
      commentIntakeNotice("active", "2026-12-09T09:00:00+09:00", NOW, TOKYO),
    ).toBeUndefined();
  });

  test("tells nothing for an item that does not receive comments", () => {
    expect(commentIntakeNotice(null, AHEAD, NOW, TOKYO)).toBeUndefined();
  });
});
