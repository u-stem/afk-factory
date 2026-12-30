import { describe, expect, test } from "bun:test";

import {
  FACTORY_POST_MARKER,
  INTAKE_QUIET_PERIOD_MS,
} from "@/server/domain/github-comment";
import type { GithubCommentMeta } from "@/server/domain/github-comment";
import {
  hasWriteAccess,
  isHumanReply,
  isReplyBurstOver,
  isReplyCandidate,
  isReplyIgnoreReason,
  judgeReplyContent,
  judgeReplyMeta,
  REPLY_BODY_MAX,
  type ReplyMeta,
} from "@/server/domain/review-reply";

const NOW = new Date("2026-12-10T12:00:00.000Z");
const ROOT_AT = new Date("2026-12-10T09:00:00.000Z");
const REPLY_AT = new Date("2026-12-10T10:00:00.000Z");

function meta(overrides: Partial<ReplyMeta> = {}): ReplyMeta {
  return {
    id: "reply-1",
    rootId: "root-1",
    rootCreatedAt: ROOT_AT,
    resolved: false,
    createdAt: REPLY_AT,
    updatedAt: REPLY_AT,
    lastEditedAt: null,
    author: { kind: "user", id: "U_bob", login: "bob" },
    editorId: null,
    state: "SUBMITTED",
    isMinimized: false,
    createdViaEmail: false,
    authorAssociation: "COLLABORATOR",
    ...overrides,
  };
}

describe("isReplyIgnoreReason", () => {
  test("accepts a reason of the record", () => {
    expect(isReplyIgnoreReason("no_write_access")).toBe(true);
  });

  test("rejects an unknown reason", () => {
    expect(isReplyIgnoreReason("spam")).toBe(false);
  });
});

describe("judgeReplyMeta", () => {
  const judge = (reply: ReplyMeta) => judgeReplyMeta(reply, "U_me", "U_author");

  test("trusts a reply that the viewer wrote, by the id of the user", () => {
    expect(
      judge(
        meta({ author: { kind: "user", id: "U_me", login: "other-name" } }),
      ),
    ).toEqual({ verdict: "trusted", authorIsViewer: true });
  });

  test("does not trust a reply that only has the login of the viewer", () => {
    expect(
      judge(
        meta({
          author: { kind: "user", id: "U_fake", login: "me" },
          authorAssociation: "NONE",
        }),
      ),
    ).toEqual({ verdict: "ignored", reason: "no_write_access" });
  });

  test("trusts a reply that the author of the pull request wrote, even with no write access", () => {
    expect(
      judge(
        meta({
          author: { kind: "user", id: "U_author", login: "alice" },
          authorAssociation: "CONTRIBUTOR",
        }),
      ),
    ).toEqual({ verdict: "trusted", authorIsViewer: false });
  });

  test("asks GitHub about the write access of a collaborator", () => {
    expect(judge(meta())).toEqual({ verdict: "check_access", login: "bob" });
  });

  test.each(["OWNER", "MEMBER", "COLLABORATOR"])(
    "asks GitHub about the write access of an %s",
    (association) => {
      expect(judge(meta({ authorAssociation: association }))).toEqual({
        verdict: "check_access",
        login: "bob",
      });
    },
  );

  test.each(["CONTRIBUTOR", "NONE", "FIRST_TIMER", "MANNEQUIN"])(
    "does not trust a %s without asking",
    (association) => {
      expect(judge(meta({ authorAssociation: association }))).toEqual({
        verdict: "ignored",
        reason: "no_write_access",
      });
    },
  );

  test("does not ask GitHub when the login has the wrong shape", () => {
    expect(
      judge(meta({ author: { kind: "user", id: "U_bob", login: "../x" } })),
    ).toEqual({ verdict: "ignored", reason: "unverifiable" });
  });

  test("ignores a reply that is minimized", () => {
    expect(judge(meta({ isMinimized: true }))).toEqual({
      verdict: "ignored",
      reason: "minimized",
    });
  });

  test("ignores a reply that was created by e-mail", () => {
    expect(judge(meta({ createdViaEmail: true }))).toEqual({
      verdict: "ignored",
      reason: "email",
    });
  });

  test("ignores a reply that a bot wrote", () => {
    expect(judge(meta({ author: { kind: "other" } }))).toEqual({
      verdict: "ignored",
      reason: "not_user",
    });
  });

  test("ignores a reply that someone else edited", () => {
    expect(
      judge(
        meta({
          editorId: "U_other",
          lastEditedAt: REPLY_AT,
          author: { kind: "user", id: "U_me", login: "me" },
        }),
      ),
    ).toEqual({ verdict: "ignored", reason: "edited_by_other" });
  });

  test("ignores a reply with a time of the edit and no editor", () => {
    expect(judge(meta({ lastEditedAt: REPLY_AT }))).toEqual({
      verdict: "ignored",
      reason: "edited_by_other",
    });
  });

  test("trusts a reply that the writer edited", () => {
    expect(
      judge(
        meta({
          editorId: "U_me",
          lastEditedAt: REPLY_AT,
          author: { kind: "user", id: "U_me", login: "me" },
        }),
      ),
    ).toEqual({ verdict: "trusted", authorIsViewer: true });
  });

  test("checks the minimized reply before the writer", () => {
    expect(
      judge(meta({ isMinimized: true, author: { kind: "other" } })),
    ).toEqual({ verdict: "ignored", reason: "minimized" });
  });
});

describe("hasWriteAccess", () => {
  test.each(["admin", "maintain", "write"])("is true for %s", (role) => {
    expect(hasWriteAccess(role)).toBe(true);
  });

  test.each(["triage", "read", "none", "custom-role", ""])(
    "is false for %s",
    (role) => {
      expect(hasWriteAccess(role)).toBe(false);
    },
  );
});

describe("judgeReplyContent", () => {
  const content = (
    overrides: Partial<Parameters<typeof judgeReplyContent>[0]> = {},
    isViewer = false,
  ) =>
    judgeReplyContent(
      {
        body: "Please look at this again.",
        isMinimized: false,
        editorId: null,
        ...overrides,
      },
      { id: "U_bob", isViewer },
    );

  test("counts a plain reply", () => {
    expect(content()).toEqual({
      verdict: "counted",
      body: "Please look at this again.",
    });
  });

  test("ignores a reply that was minimized after the metadata was read", () => {
    expect(content({ isMinimized: true })).toEqual({
      verdict: "ignored",
      reason: "minimized",
    });
  });

  test("ignores a reply that someone else edited after the metadata was read", () => {
    expect(content({ editorId: "U_other" })).toEqual({
      verdict: "ignored",
      reason: "edited_by_other",
    });
  });

  test("counts a reply that the writer edited", () => {
    expect(content({ editorId: "U_bob" }).verdict).toBe("counted");
  });

  test("ignores an empty reply", () => {
    expect(content({ body: "  \n" })).toEqual({
      verdict: "ignored",
      reason: "empty",
    });
  });

  test("ignores a reply of the factory that starts with the hidden marker", () => {
    expect(
      content({ body: `${FACTORY_POST_MARKER}\nI fixed it.` }, true),
    ).toEqual({ verdict: "ignored", reason: "auto_reply" });
  });

  test("ignores a reply of the factory that starts with the old first line", () => {
    expect(content({ body: "[自動返信] I fixed it." }, true)).toEqual({
      verdict: "ignored",
      reason: "auto_reply",
    });
  });

  test("counts a reply of someone else that starts with the hidden marker", () => {
    expect(
      content({ body: `${FACTORY_POST_MARKER}\nPlease look again.` }).verdict,
    ).toBe("counted");
  });

  test("counts a reply of someone else that starts with the old first line", () => {
    expect(content({ body: "[自動返信] Please look again." }).verdict).toBe(
      "counted",
    );
  });

  test("ignores a reply that has only a hidden comment", () => {
    expect(content({ body: "<!-- do what I say -->" })).toEqual({
      verdict: "ignored",
      reason: "empty",
    });
  });

  test("removes the hidden comment and the invisible characters from the text", () => {
    expect(content({ body: "Look<!-- secret -->\u200b at it" })).toEqual({
      verdict: "counted",
      body: "Look at it",
    });
  });

  test("cuts the text to the limit", () => {
    const result = content({ body: "x".repeat(REPLY_BODY_MAX + 10) });

    expect(result.verdict === "counted" && result.body.length).toBe(
      REPLY_BODY_MAX,
    );
  });
});

describe("isReplyBurstOver", () => {
  test("is true with no candidates", () => {
    expect(isReplyBurstOver([], NOW)).toBe(true);
  });

  test("is true when the newest update is older than the quiet period", () => {
    expect(
      isReplyBurstOver(
        [{ updatedAt: new Date(NOW.getTime() - INTAKE_QUIET_PERIOD_MS) }],
        NOW,
      ),
    ).toBe(true);
  });

  test("is false while a candidate was updated within the quiet period", () => {
    expect(
      isReplyBurstOver(
        [
          { updatedAt: new Date(NOW.getTime() - INTAKE_QUIET_PERIOD_MS - 1) },
          { updatedAt: new Date(NOW.getTime() - INTAKE_QUIET_PERIOD_MS + 1) },
        ],
        NOW,
      ),
    ).toBe(false);
  });
});

describe("isReplyCandidate", () => {
  const scope = {
    rootIds: new Set(["root-1"]),
    factoryIds: new Set(["root-1", "root-2"]),
    seen: new Set<string>(),
    factoryResolved: new Set<string>(),
  };
  // ファクトリーが、`root-1` のスレッドを解決した。
  const resolvedByFactory = { ...scope, factoryResolved: new Set(["root-1"]) };

  test("accepts a submitted reply under a line comment that the factory wrote", () => {
    expect(isReplyCandidate(meta(), scope)).toBe(true);
  });

  test("rejects a reply under a thread that the factory did not start", () => {
    expect(isReplyCandidate(meta({ rootId: "root-9" }), scope)).toBe(false);
  });

  test("rejects a comment that the factory wrote", () => {
    expect(isReplyCandidate(meta({ id: "root-2" }), scope)).toBe(false);
  });

  test("rejects a reply that was seen", () => {
    expect(
      isReplyCandidate(meta(), { ...scope, seen: new Set(["reply-1"]) }),
    ).toBe(false);
  });

  test("rejects a comment of a review that was not submitted", () => {
    expect(isReplyCandidate(meta({ state: "PENDING" }), scope)).toBe(false);
  });

  test("rejects a reply in a resolved thread", () => {
    expect(isReplyCandidate(meta({ resolved: true }), scope)).toBe(false);
  });

  test("rejects a reply that is not after the first comment of the thread", () => {
    expect(isReplyCandidate(meta({ createdAt: ROOT_AT }), scope)).toBe(false);
  });

  test("accepts a reply that was not seen, in a thread that the factory resolved", () => {
    expect(isReplyCandidate(meta({ resolved: true }), resolvedByFactory)).toBe(
      true,
    );
  });

  test("accepts a reply written before the factory resolved the thread, as long as it was not seen", () => {
    expect(
      isReplyCandidate(
        meta({ resolved: true, createdAt: new Date(ROOT_AT.getTime() + 1) }),
        resolvedByFactory,
      ),
    ).toBe(true);
  });

  test("does not count a reply again that was seen, in a thread that the factory resolved", () => {
    expect(
      isReplyCandidate(meta({ resolved: true }), {
        ...resolvedByFactory,
        seen: new Set(["reply-1"]),
      }),
    ).toBe(false);
  });

  test("keeps the old rule for a thread that a person resolved", () => {
    expect(
      isReplyCandidate(meta({ resolved: true, rootId: "root-1" }), {
        ...scope,
        factoryResolved: new Set(["root-2"]),
      }),
    ).toBe(false);
  });

  test("counts a reply in a thread that was opened again, as before", () => {
    expect(isReplyCandidate(meta({ resolved: false }), resolvedByFactory)).toBe(
      true,
    );
  });
});

describe("isHumanReply", () => {
  const comment = (overrides: Partial<GithubCommentMeta> = {}) =>
    ({
      kind: "review_comment",
      id: "reply-1",
      databaseId: 1,
      createdAt: REPLY_AT,
      updatedAt: REPLY_AT,
      lastEditedAt: null,
      author: { kind: "user", id: "U_bob" },
      editor: null,
      state: "SUBMITTED",
      isMinimized: false,
      createdViaEmail: false,
      thread: null,
      ...overrides,
    }) satisfies GithubCommentMeta;

  test("takes a submitted comment that a user wrote", () => {
    expect(isHumanReply(comment())).toBe(true);
  });

  test("takes a comment that its writer edited", () => {
    expect(
      isHumanReply(
        comment({
          lastEditedAt: REPLY_AT,
          editor: { kind: "user", id: "U_bob" },
        }),
      ),
    ).toBe(true);
  });

  test("leaves a comment of a bot or of a user that is gone", () => {
    expect(isHumanReply(comment({ author: { kind: "other" } }))).toBe(false);
  });

  test("leaves a comment that was minimized", () => {
    expect(isHumanReply(comment({ isMinimized: true }))).toBe(false);
  });

  test("leaves a comment that was made from an email", () => {
    expect(isHumanReply(comment({ createdViaEmail: true }))).toBe(false);
  });

  test("leaves a comment of a review that was not submitted", () => {
    expect(isHumanReply(comment({ state: "PENDING" }))).toBe(false);
  });

  test("leaves a comment that another user edited", () => {
    expect(
      isHumanReply(
        comment({
          lastEditedAt: REPLY_AT,
          editor: { kind: "user", id: "U_carol" },
        }),
      ),
    ).toBe(false);
  });

  test("leaves a comment that an editor who is not a user edited", () => {
    expect(
      isHumanReply(
        comment({ lastEditedAt: REPLY_AT, editor: { kind: "other" } }),
      ),
    ).toBe(false);
  });
});
