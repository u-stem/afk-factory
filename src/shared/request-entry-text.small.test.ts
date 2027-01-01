import { describe, expect, test } from "bun:test";

import {
  CHANGE_REQUEST_ENTRY_KINDS,
  isDelegatedEntryKind,
} from "@/server/domain/change-request";
import type { ChangeRequestStop } from "@/shared/api-types";
import {
  type ChangeRequestWait,
  changeRequestWaitOf,
  COMMENT_INTAKE_NOTICES,
  commentIntakeNotice,
  DELEGATED_SOURCE_LABEL,
  entrySourceWords,
  entryText,
  FINDING_SOURCE_LABEL,
  FINDING_WHOLE_PULL_REQUEST,
  GITHUB_SOURCE_LABEL,
  hasFindingEntry,
  hasGithubEntry,
  OUTDATED_LABEL,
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

describe("hasFindingEntry", () => {
  test("is true when one entry is a finding of a review", () => {
    expect(hasFindingEntry([{ finding: null }, { finding: {} }])).toBe(true);
  });

  test("is false for entries without a finding", () => {
    expect(hasFindingEntry([{ finding: null }, {}])).toBe(false);
  });
});

describe("entrySourceWords", () => {
  test("writes GitHub, the place and the mark of a changed diff for a comment", () => {
    expect(
      entrySourceWords({
        kind: "review_comment",
        github: { location: "src/a.ts:12", outdated: true },
      }),
    ).toEqual([
      { text: GITHUB_SOURCE_LABEL, path: false },
      { text: "src/a.ts:12", path: true },
      { text: OUTDATED_LABEL, path: false },
    ]);
  });

  test("writes only GitHub for a comment without a place", () => {
    expect(
      entrySourceWords({
        kind: "review_comment",
        github: { location: null, outdated: false },
      }),
    ).toEqual([{ text: GITHUB_SOURCE_LABEL, path: false }]);
  });

  test("writes the source and the place for a finding", () => {
    expect(
      entrySourceWords({
        kind: "review_finding",
        github: null,
        finding: { location: "src/a.ts:12" },
      }),
    ).toEqual([
      { text: FINDING_SOURCE_LABEL, path: false },
      { text: "src/a.ts:12", path: true },
    ]);
  });

  test("writes the whole pull request for a finding that has no file", () => {
    expect(
      entrySourceWords({
        kind: "review_finding",
        github: null,
        finding: { location: null },
      }),
    ).toEqual([
      { text: FINDING_SOURCE_LABEL, path: false },
      { text: FINDING_WHOLE_PULL_REQUEST, path: false },
    ]);
  });

  test("writes nothing for an entry that was typed", () => {
    expect(
      entrySourceWords({ kind: "screen", github: null, finding: null }),
    ).toBeNull();
  });

  test("writes nothing for an entry that has no finding at all", () => {
    expect(entrySourceWords({ kind: "screen", github: null })).toBeNull();
  });

  test.each(["delegated", "delegated_conflict"])(
    "writes that a %s entry came over MCP",
    (kind) => {
      expect(entrySourceWords({ kind, github: null })).toEqual([
        { text: DELEGATED_SOURCE_LABEL, path: false },
      ]);
    },
  );

  test("names the source of a finding as the finding of a review", () => {
    expect(FINDING_SOURCE_LABEL).toBe("レビューの指摘");
  });
});

describe("entryText", () => {
  test("writes the title alone for a finding", () => {
    expect(
      entryText({
        body: "The second read is stale.",
        finding: { title: "Twice" },
      }),
    ).toBe("Twice");
  });

  test("does not write the body of a finding, with its fences and lists", () => {
    expect(
      entryText({
        body: "```suggestion\nconst a = 1;\n```\n- one\n- two",
        finding: { title: "Twice" },
      }),
    ).not.toContain("```");
  });

  test("writes the body alone for an entry that is not a finding", () => {
    expect(entryText({ body: "Rename it.", finding: null })).toBe("Rename it.");
  });

  test("writes the body alone for an entry without the field", () => {
    expect(entryText({ body: "Rename it." })).toBe("Rename it.");
  });
});

describe("changeRequestWaitOf", () => {
  // サーバーは、依頼を止めているものを、`cause` で答える。
  const requestOf = (
    kind: string,
    cause: ChangeRequestStop["cause"] | null,
    willStart = cause === null,
  ) => ({
    entries: [{ kind }],
    willStart,
    wait: cause === null ? null : { cause },
  });

  test("is nothing without a queued request", () => {
    expect(changeRequestWaitOf(null)).toBeUndefined();
  });

  test("is nothing for a request that only waits for a slot", () => {
    expect(changeRequestWaitOf(requestOf("screen", null))).toBeUndefined();
  });

  // どの種別の依頼を何が止めるかは、サーバーが決める。ここでは、種別によらず、答えのとおりに言う。
  test.each<[ChangeRequestStop["cause"], ChangeRequestWait]>([
    ["repository_unavailable", "repository_unavailable"],
    ["finding_off", "finding_off"],
    ["finding_review_off", "finding_review_off"],
    ["finding_label_gone", "finding_label"],
    ["finding_label_unverified", "finding_label_unverified"],
    ["auto_run_off", "auto_run"],
    ["review_undecided", "review"],
    ["usage_limited", "usage_limited"],
    ["usage_threshold", "usage_threshold"],
    ["repository_busy", "repository_busy"],
    ["pull_request_busy", "pull_request_busy"],
    ["docker_busy", "docker_busy"],
    ["docker_not_ready", "docker_not_ready"],
    ["docker_login_missing", "docker_login_missing"],
    ["docker_github_login", "docker_github_login"],
    ["held", "held"],
    ["update_pending", "update_pending"],
  ])("tells what stops the request: %s", (cause, expected) => {
    expect(
      ["screen", "issue_comment", "review_finding"].map((kind) =>
        changeRequestWaitOf(requestOf(kind, cause)),
      ),
    ).toEqual([expected, expected, expected]);
  });

  test.each<ChangeRequestStop["cause"]>([
    "ci_running",
    "paused_by_person",
    "resume_needed",
    "answer_needed",
  ])("is nothing for a cause that never stops a request: %s", (cause) => {
    expect(changeRequestWaitOf(requestOf("screen", cause))).toBeUndefined();
  });

  test.each<ChangeRequestStop["cause"]>([
    "auto_run_off",
    "usage_threshold",
    "usage_limited",
    "repository_unavailable",
    "review_undecided",
  ])(
    "waits for the resolution when a request of the factory does not start for %s",
    (cause) => {
      expect(changeRequestWaitOf(requestOf("auto_conflict", cause))).toBe(
        "resolution",
      );
    },
  );

  test("tells the other run for a request of the factory that starts after it", () => {
    expect(
      changeRequestWaitOf(requestOf("auto_conflict", "repository_busy", true)),
    ).toBe("repository_busy");
  });

  // `wait` の欄を持たない古いサーバーの応答。
  test.each(["screen", "issue_comment", "auto_conflict"])(
    "is nothing for the answer of a server without the reason (%s)",
    (kind) => {
      expect(
        changeRequestWaitOf({ entries: [{ kind }], willStart: false }),
      ).toBeUndefined();
    },
  );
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
      "GitHub への問い合わせが回数の上限に達したためです。9:15 より後に受け取りを再開します。",
    );
  });

  test("tells the date too when the time to resume is not today", () => {
    expect(
      commentIntakeNotice("active", "2026-12-10T00:05:00+09:00", NOW, TOKYO)
        ?.detail,
    ).toBe(
      "GitHub への問い合わせが回数の上限に達したためです。12月10日 0:05 より後に受け取りを再開します。",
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

describe("entrySourceWords and isDelegatedEntryKind of the server", () => {
  test.each(CHANGE_REQUEST_ENTRY_KINDS)(
    "agree on whether an entry of the kind %s came over MCP",
    (kind) => {
      const words = entrySourceWords({ kind, github: null }) ?? [];

      expect(words.some(({ text }) => text === DELEGATED_SOURCE_LABEL)).toBe(
        isDelegatedEntryKind(kind),
      );
    },
  );
});
