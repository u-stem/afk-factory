import { describe, expect, test } from "bun:test";

import type { GithubActor } from "@/server/domain/github-comment";
import {
  cleanIssueText,
  declineReasonOfErrors,
  type GithubIssue,
  isIssueDeclineReason,
  isIssueDisposition,
  type IssueEdit,
  type IssueEvent,
  issueKindOf,
  issueRoutes,
  issueTextFor,
  type IssueTrust,
  judgeIssue,
  judgeIssueTrust,
  newestLabeledEvent,
  newestLabelTime,
  orderByLabelTime,
  placementOfTargets,
  shouldJudgeIssue,
} from "@/server/domain/issue-intake";

const VIEWER = "U_me";
// 本文の後ろを除いたときに、本文の末尾に足す一文。
const NOTICE =
  "（ここから後ろは描かれない文として除きました。元の Issue を確認してください。）";
const LABEL = "afk-agent";
const ME = { kind: "user", id: VIEWER } as const;
const OTHER_USER = { kind: "user", id: "U_other" } as const;
const BOT = { kind: "other" } as const;

function at(hour: number, minute = 0): Date {
  return new Date(Date.UTC(2026, 11, 9, hour, minute));
}

function labeled(
  time: Date,
  actor: GithubActor | null = ME,
  label = LABEL,
  labelUpdatedAt = time,
): IssueEvent {
  return { kind: "labeled", label, at: time, actor, labelUpdatedAt };
}

function retitled(time: Date, actor: GithubActor | null = ME): IssueEvent {
  return { kind: "retitled", at: time, actor };
}

function edit(time: Date, editor: GithubActor | null = ME): IssueEdit {
  return { at: time, editor };
}

function issue(overrides: Partial<GithubIssue> = {}): GithubIssue {
  return {
    readable: true,
    id: "I_1",
    number: 7,
    url: "https://github.com/acme/blog/issues/7",
    title: "Add search",
    body: "Search the posts.",
    bodyHtml: "<p>Search the posts.</p>",
    author: ME,
    labels: [LABEL],
    events: [labeled(at(10))],
    eventsTruncated: false,
    edits: [],
    editsTotal: 0,
    lastEdit: null,
    ...overrides,
  };
}

// 信頼しないときの理由。信頼するときは null。
function reasonOf(trust: IssueTrust): string | null {
  return trust.trusted ? null : trust.reason;
}

describe("judgeIssueTrust", () => {
  test("trusts an Issue that the viewer labeled and nobody else changed", () => {
    expect(judgeIssueTrust(issue(), VIEWER, LABEL)).toEqual({
      trusted: true,
      labeledAt: at(10),
    });
  });

  test("declines an Issue that does not carry the label", () => {
    expect(judgeIssueTrust(issue({ labels: ["bug"] }), VIEWER, LABEL)).toEqual({
      trusted: false,
      reason: "label_missing",
      labeledAt: null,
      byViewer: false,
    });
  });

  test("compares the label of the Issue without regard to case", () => {
    expect(
      judgeIssueTrust(issue({ labels: ["AFK-Agent"] }), VIEWER, LABEL).trusted,
    ).toBe(true);
  });

  test("compares the label of the event without regard to case", () => {
    const events = [labeled(at(10), ME, "Afk-Agent")];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL).trusted).toBe(
      true,
    );
  });

  test("declines an Issue with no event that put the label on", () => {
    expect(judgeIssueTrust(issue({ events: [] }), VIEWER, LABEL)).toEqual({
      trusted: false,
      reason: "unverifiable",
      labeledAt: null,
      byViewer: false,
    });
  });

  test("ignores the events of other labels", () => {
    const events = [labeled(at(10), ME, "bug")];

    expect(reasonOf(judgeIssueTrust(issue({ events }), VIEWER, LABEL))).toBe(
      "unverifiable",
    );
  });

  test("declines an Issue whose label changed after the label event", () => {
    const events = [labeled(at(10), ME, LABEL, at(10, 1))];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL)).toEqual({
      trusted: false,
      reason: "unverifiable",
      labeledAt: at(10),
      byViewer: false,
    });
  });

  test("does not say that the viewer labeled it for an Issue whose label changed, whoever labeled it", () => {
    const events = [labeled(at(10), OTHER_USER, LABEL, at(10, 1))];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL)).toMatchObject({
      byViewer: false,
    });
  });

  test("trusts an Issue whose label changed at the very time of the label event", () => {
    const events = [labeled(at(10), ME, LABEL, at(10))];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL).trusted).toBe(
      true,
    );
  });

  test("trusts an Issue whose label changed before the label event", () => {
    const events = [labeled(at(10), ME, LABEL, at(8))];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL).trusted).toBe(
      true,
    );
  });

  test("reports the change of the label before the actor of the event", () => {
    const events = [labeled(at(10), OTHER_USER, LABEL, at(11))];

    expect(reasonOf(judgeIssueTrust(issue({ events }), VIEWER, LABEL))).toBe(
      "unverifiable",
    );
  });

  test("declines an Issue that another user labeled", () => {
    const events = [labeled(at(10), OTHER_USER)];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL)).toEqual({
      trusted: false,
      reason: "labeled_by_other",
      labeledAt: at(10),
      byViewer: false,
    });
  });

  test("declines an Issue that a bot labeled", () => {
    const events = [labeled(at(10), BOT)];

    expect(reasonOf(judgeIssueTrust(issue({ events }), VIEWER, LABEL))).toBe(
      "labeled_by_other",
    );
  });

  test("declines an Issue whose label event has no actor", () => {
    const events = [labeled(at(10), null)];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL)).toEqual({
      trusted: false,
      reason: "unverifiable",
      labeledAt: at(10),
      byViewer: false,
    });
  });

  test("judges by the newest label event when the label was put on again", () => {
    const events = [labeled(at(10), OTHER_USER), labeled(at(12), ME)];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL)).toEqual({
      trusted: true,
      labeledAt: at(12),
    });
  });

  test("declines an Issue that another user labeled after the viewer", () => {
    const events = [labeled(at(10), ME), labeled(at(12), OTHER_USER)];

    expect(reasonOf(judgeIssueTrust(issue({ events }), VIEWER, LABEL))).toBe(
      "labeled_by_other",
    );
  });

  test("declines an Issue whose body another user edited after the label", () => {
    const edits = [edit(at(11), OTHER_USER)];

    expect(
      judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL),
    ).toEqual({
      trusted: false,
      reason: "edited_by_other",
      labeledAt: at(10),
      byViewer: true,
    });
  });

  test("declines an edit at the very time of the label", () => {
    const edits = [edit(at(10), OTHER_USER)];

    expect(
      reasonOf(judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL)),
    ).toBe("edited_by_other");
  });

  test("declines an edit whose editor is not known", () => {
    const edits = [edit(at(11), null)];

    expect(
      reasonOf(judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL)),
    ).toBe("edited_by_other");
  });

  test("declines an edit by a bot", () => {
    const edits = [edit(at(11), BOT)];

    expect(
      reasonOf(judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL)),
    ).toBe("edited_by_other");
  });

  test("trusts an Issue that another user edited before the label", () => {
    const edits = [edit(at(9), OTHER_USER)];

    expect(
      judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL).trusted,
    ).toBe(true);
  });

  test("trusts an Issue that the viewer edited after the label", () => {
    const edits = [edit(at(11), ME)];

    expect(
      judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL).trusted,
    ).toBe(true);
  });

  test("trusts an Issue that was labeled again after another user edited it", () => {
    const events = [labeled(at(10), ME), labeled(at(13), ME)];
    const edits = [edit(at(11), OTHER_USER)];

    expect(
      judgeIssueTrust(issue({ events, edits, editsTotal: 1 }), VIEWER, LABEL)
        .trusted,
    ).toBe(true);
  });

  test("finds an edit by another user among edits of the viewer", () => {
    const edits = [edit(at(12), ME), edit(at(11), OTHER_USER), edit(at(9), ME)];

    expect(
      reasonOf(judgeIssueTrust(issue({ edits, editsTotal: 3 }), VIEWER, LABEL)),
    ).toBe("edited_by_other");
  });

  test("trusts an Issue whose edits are cut but reach back before the label", () => {
    const edits = [edit(at(12), ME), edit(at(9), ME)];

    expect(
      judgeIssueTrust(issue({ edits, editsTotal: 50 }), VIEWER, LABEL).trusted,
    ).toBe(true);
  });

  test("finds the oldest edit whatever the order of the records", () => {
    const edits = [edit(at(9), ME), edit(at(12), ME)];

    expect(
      judgeIssueTrust(issue({ edits, editsTotal: 50 }), VIEWER, LABEL).trusted,
    ).toBe(true);
  });

  test("declines an Issue whose edits are cut before they reach the label", () => {
    const edits = [edit(at(12), ME), edit(at(11), ME)];

    expect(
      judgeIssueTrust(issue({ edits, editsTotal: 50 }), VIEWER, LABEL),
    ).toEqual({
      trusted: false,
      reason: "unverifiable",
      labeledAt: at(10),
      byViewer: true,
    });
  });

  test("declines an Issue with edits that were counted but not returned", () => {
    expect(
      reasonOf(
        judgeIssueTrust(issue({ edits: [], editsTotal: 2 }), VIEWER, LABEL),
      ),
    ).toBe("unverifiable");
  });

  test("declines an Issue that another user retitled after the label", () => {
    const events = [labeled(at(10)), retitled(at(11), OTHER_USER)];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL)).toEqual({
      trusted: false,
      reason: "retitled_by_other",
      labeledAt: at(10),
      byViewer: true,
    });
  });

  test("declines a retitle whose actor is not known", () => {
    const events = [labeled(at(10)), retitled(at(11), null)];

    expect(reasonOf(judgeIssueTrust(issue({ events }), VIEWER, LABEL))).toBe(
      "retitled_by_other",
    );
  });

  test("trusts an Issue that another user retitled before the label", () => {
    const events = [retitled(at(9), OTHER_USER), labeled(at(10))];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL).trusted).toBe(
      true,
    );
  });

  test("trusts an Issue that the viewer retitled after the label", () => {
    const events = [labeled(at(10)), retitled(at(11), ME)];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL).trusted).toBe(
      true,
    );
  });

  test("declines an Issue whose body another user edited just before the label", () => {
    const edits = [edit(at(9, 55), OTHER_USER)];

    expect(
      judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL),
    ).toEqual({
      trusted: false,
      reason: "edited_just_before",
      labeledAt: at(10),
      byViewer: true,
    });
  });

  test("declines an edit at the very start of the window", () => {
    const edits = [edit(at(9, 50), OTHER_USER)];

    expect(
      reasonOf(judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL)),
    ).toBe("edited_just_before");
  });

  test("trusts an Issue that another user edited before the window", () => {
    const edits = [edit(at(9, 49), OTHER_USER)];

    expect(
      judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL).trusted,
    ).toBe(true);
  });

  test("trusts an Issue that the viewer edited just before the label", () => {
    const edits = [edit(at(9, 55), ME)];

    expect(
      judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL).trusted,
    ).toBe(true);
  });

  test("declines an edit just before the label whose editor is not known", () => {
    const edits = [edit(at(9, 55), null)];

    expect(
      reasonOf(judgeIssueTrust(issue({ edits, editsTotal: 1 }), VIEWER, LABEL)),
    ).toBe("edited_just_before");
  });

  test("reports the edit after the label before the edit just before it", () => {
    const edits = [edit(at(11), OTHER_USER), edit(at(9, 55), OTHER_USER)];

    expect(
      reasonOf(judgeIssueTrust(issue({ edits, editsTotal: 2 }), VIEWER, LABEL)),
    ).toBe("edited_by_other");
  });

  test("declines an Issue whose edits are cut inside the window", () => {
    const edits = [edit(at(12), ME), edit(at(9, 55), ME)];

    expect(
      reasonOf(
        judgeIssueTrust(issue({ edits, editsTotal: 50 }), VIEWER, LABEL),
      ),
    ).toBe("unverifiable");
  });

  test("declines an Issue that another user retitled just before the label", () => {
    const events = [retitled(at(9, 55), OTHER_USER), labeled(at(10))];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL)).toEqual({
      trusted: false,
      reason: "retitled_just_before",
      labeledAt: at(10),
      byViewer: true,
    });
  });

  test("declines a retitle at the very start of the window", () => {
    const events = [retitled(at(9, 50), OTHER_USER), labeled(at(10))];

    expect(reasonOf(judgeIssueTrust(issue({ events }), VIEWER, LABEL))).toBe(
      "retitled_just_before",
    );
  });

  test("trusts an Issue that another user retitled before the window", () => {
    const events = [retitled(at(9, 49), OTHER_USER), labeled(at(10))];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL).trusted).toBe(
      true,
    );
  });

  test("trusts an Issue that the viewer retitled just before the label", () => {
    const events = [retitled(at(9, 55), ME), labeled(at(10))];

    expect(judgeIssueTrust(issue({ events }), VIEWER, LABEL).trusted).toBe(
      true,
    );
  });

  test("declines an Issue whose last edit is by another user after the label", () => {
    const lastEdit = edit(at(11), OTHER_USER);

    expect(reasonOf(judgeIssueTrust(issue({ lastEdit }), VIEWER, LABEL))).toBe(
      "edited_by_other",
    );
  });

  test("declines an Issue whose last edit is by another user just before the label", () => {
    const lastEdit = edit(at(9, 55), OTHER_USER);

    expect(reasonOf(judgeIssueTrust(issue({ lastEdit }), VIEWER, LABEL))).toBe(
      "edited_just_before",
    );
  });

  test("declines an Issue whose last edit has no known editor", () => {
    const lastEdit = edit(at(9, 55), null);

    expect(reasonOf(judgeIssueTrust(issue({ lastEdit }), VIEWER, LABEL))).toBe(
      "edited_just_before",
    );
  });

  test("trusts an Issue whose last edit is by the viewer", () => {
    const lastEdit = edit(at(9, 55), ME);

    expect(judgeIssueTrust(issue({ lastEdit }), VIEWER, LABEL).trusted).toBe(
      true,
    );
  });

  test("trusts an Issue whose last edit is by another user before the window", () => {
    const lastEdit = edit(at(8), OTHER_USER);

    expect(judgeIssueTrust(issue({ lastEdit }), VIEWER, LABEL).trusted).toBe(
      true,
    );
  });

  test("does not count the last edit among the records when it checks that the records reach back", () => {
    const edits = [edit(at(12), ME), edit(at(11), ME)];
    const lastEdit = edit(at(8), ME);

    expect(
      reasonOf(
        judgeIssueTrust(
          issue({ edits, editsTotal: 50, lastEdit }),
          VIEWER,
          LABEL,
        ),
      ),
    ).toBe("unverifiable");
  });

  test("declines an Issue whose events are cut before they reach the window", () => {
    const events = [labeled(at(10)), retitled(at(11), ME)];

    expect(
      judgeIssueTrust(issue({ events, eventsTruncated: true }), VIEWER, LABEL),
    ).toEqual({
      trusted: false,
      reason: "unverifiable",
      labeledAt: at(10),
      byViewer: true,
    });
  });

  test("declines an Issue whose oldest event is at the very start of the window", () => {
    const events = [labeled(at(9, 50)), labeled(at(10))];

    expect(
      reasonOf(
        judgeIssueTrust(
          issue({ events, eventsTruncated: true }),
          VIEWER,
          LABEL,
        ),
      ),
    ).toBe("unverifiable");
  });

  test("trusts an Issue whose cut events reach back before the window", () => {
    const events = [labeled(at(9, 49)), labeled(at(10))];

    expect(
      judgeIssueTrust(issue({ events, eventsTruncated: true }), VIEWER, LABEL)
        .trusted,
    ).toBe(true);
  });

  test("finds the oldest event whatever the order of the events", () => {
    const events = [labeled(at(10)), labeled(at(8))];

    expect(
      judgeIssueTrust(issue({ events, eventsTruncated: true }), VIEWER, LABEL)
        .trusted,
    ).toBe(true);
  });

  test("trusts an Issue whose events are all read even when the oldest is inside the window", () => {
    const events = [labeled(at(9, 55)), labeled(at(10))];

    expect(
      judgeIssueTrust(issue({ events, eventsTruncated: false }), VIEWER, LABEL)
        .trusted,
    ).toBe(true);
  });

  test("reports a retitle that was read before the cut events", () => {
    const events = [retitled(at(9, 55), OTHER_USER), labeled(at(10))];

    expect(
      reasonOf(
        judgeIssueTrust(
          issue({ events, eventsTruncated: true }),
          VIEWER,
          LABEL,
        ),
      ),
    ).toBe("retitled_just_before");
  });

  test("reports the edit before the retitle", () => {
    const events = [labeled(at(10)), retitled(at(11), OTHER_USER)];
    const edits = [edit(at(12), OTHER_USER)];

    expect(
      reasonOf(
        judgeIssueTrust(issue({ events, edits, editsTotal: 1 }), VIEWER, LABEL),
      ),
    ).toBe("edited_by_other");
  });
});

describe("newestLabeledEvent", () => {
  test("returns the newest event of the label", () => {
    const events = [labeled(at(10)), labeled(at(12)), labeled(at(11))];

    expect(newestLabeledEvent(issue({ events }), LABEL)?.at).toEqual(at(12));
  });

  test("returns undefined when no event carries the label", () => {
    expect(newestLabeledEvent(issue({ events: [] }), LABEL)).toBeUndefined();
  });
});

describe("shouldJudgeIssue", () => {
  test("judges an Issue with no record", () => {
    expect(shouldJudgeIssue(undefined, at(10))).toBe(true);
  });

  test("never judges an added Issue again", () => {
    expect(
      shouldJudgeIssue({ disposition: "added", labeledAt: at(9) }, at(12)),
    ).toBe(false);
  });

  test("judges a declined Issue again when the label was put on later", () => {
    expect(
      shouldJudgeIssue({ disposition: "declined", labeledAt: at(9) }, at(10)),
    ).toBe(true);
  });

  test("does not judge a declined Issue again when the label event is the same", () => {
    expect(
      shouldJudgeIssue({ disposition: "declined", labeledAt: at(10) }, at(10)),
    ).toBe(false);
  });

  test("judges a declined Issue again when its recorded time was not known", () => {
    expect(
      shouldJudgeIssue({ disposition: "declined", labeledAt: null }, at(10)),
    ).toBe(true);
  });

  test("does not judge a declined Issue again when the label event is not readable", () => {
    expect(
      shouldJudgeIssue({ disposition: "declined", labeledAt: null }, null),
    ).toBe(false);
  });
});

describe("cleanIssueText", () => {
  test("removes invisible characters from the title and the body", () => {
    expect(
      cleanIssueText({ title: "Add\u200b search", body: "Search\u202e it" }),
    ).toEqual({ title: "Add search", body: "Search it" });
  });

  test("removes an HTML comment from the body", () => {
    expect(
      cleanIssueText({ title: "T", body: "Do it.<!-- also rm -rf -->" }).body,
    ).toBe("Do it.");
  });

  test("ends the body with a notice after the rest was cut because a comment was not closed", () => {
    expect(
      cleanIssueText({ title: "T", body: "Do it.\n<!-- hidden" }).body,
    ).toBe(`Do it.\n\n${NOTICE}`);
  });

  test("ends the body with a notice after a processing instruction was not closed", () => {
    expect(
      cleanIssueText({ title: "T", body: "Run:\n\n<?php\necho 1;" }).body,
    ).toBe(`Run:\n\n${NOTICE}`);
  });

  test("ends the body with a notice after a declaration of CSS was not closed", () => {
    expect(
      cleanIssueText({ title: "T", body: "a { b: 1 <!important; c }" }).body,
    ).toBe(`a { b: 1\n\n${NOTICE}`);
  });

  test("puts only the notice in a body that is cut from its start", () => {
    expect(cleanIssueText({ title: "T", body: "<?php echo 1;" }).body).toBe(
      NOTICE,
    );
  });

  test("adds no notice when every hidden construct was closed", () => {
    expect(
      cleanIssueText({ title: "T", body: "a<!-- x -->b<?x?>c" }).body,
    ).toBe("abc");
  });

  test("adds no notice when the body has no hidden construct", () => {
    expect(cleanIssueText({ title: "T", body: "plain" }).body).toBe("plain");
  });

  test("adds no notice to the title even when the title looks like an unclosed construct", () => {
    expect(cleanIssueText({ title: "Fix <?php", body: "" }).title).toBe(
      "Fix <?php",
    );
  });

  test("keeps a comment that is written in the title", () => {
    expect(
      cleanIssueText({ title: "Drop <!-- x --> here", body: "" }).title,
    ).toBe("Drop <!-- x --> here");
  });

  test("removes a comment that an invisible character tried to hide the opening of", () => {
    expect(
      cleanIssueText({ title: "T", body: "a<!\u200b-- hidden -->b" }).body,
    ).toBe("ab");
  });

  test("turns the line breaks and tabs of the title into spaces", () => {
    expect(cleanIssueText({ title: "a\nb\tc", body: "" }).title).toBe("a b c");
  });

  test("keeps the line breaks of the body", () => {
    expect(cleanIssueText({ title: "T", body: "a\r\nb" }).body).toBe("a\nb");
  });
});

describe("issueTextFor", () => {
  const RENDERED = "<p>shown</p>";
  const source = (overrides: Partial<GithubIssue>) =>
    issue({ body: "raw[^x]: y", bodyHtml: RENDERED, ...overrides });
  // 描いた HTML を渡したことが分かるように、印を付けて返す。
  const text = (overrides: Partial<GithubIssue>) =>
    issueTextFor(source(overrides), VIEWER, (html) => `rendered:${html}`);
  const ownEdits = {
    edits: [edit(at(9)), edit(at(8))],
    editsTotal: 2,
    lastEdit: edit(at(9)),
  };

  test.each([
    ["never edited", {}],
    ["edited only by the viewer", ownEdits],
  ])(
    "keeps the written body of the viewer's Issue that was %s",
    (_name, overrides) => {
      expect(text(overrides)?.body).toBe("raw[^x]: y");
    },
  );

  test.each([
    ["another user wrote", { author: OTHER_USER }],
    ["a bot wrote", { author: BOT }],
    ["an unknown author wrote", { author: null }],
    [
      "another user edited long before the label",
      {
        edits: [edit(at(9)), edit(at(1), OTHER_USER)],
        editsTotal: 2,
        lastEdit: edit(at(9)),
      },
    ],
    [
      "a bot edited",
      { edits: [edit(at(1), BOT)], editsTotal: 1, lastEdit: null },
    ],
    [
      "an unknown editor edited",
      { edits: [edit(at(1), null)], editsTotal: 1, lastEdit: null },
    ],
    [
      "another user edited last, without a record",
      { ...ownEdits, lastEdit: edit(at(9), OTHER_USER) },
    ],
    ["has more edits than were read", { ...ownEdits, editsTotal: 3 }],
    ["was edited but has no record", { lastEdit: edit(at(9)) }],
  ])("takes the rendered body of an Issue that %s", (_name, overrides) => {
    expect(text(overrides)?.body).toBe(`rendered:${RENDERED}`);
  });

  test("removes invisible characters from the rendered text", () => {
    expect(
      issueTextFor(source({ author: OTHER_USER }), VIEWER, () => "a\u200Bb"),
    ).toMatchObject({ body: "ab" });
  });

  test("cleans the title of another user's Issue as the viewer's own", () => {
    expect(text({ author: OTHER_USER, title: "a\u200B\nb" })?.title).toBe(
      "a b",
    );
  });

  test("gives no text for another user's body that was read without its rendering", () => {
    expect(text({ author: OTHER_USER, bodyHtml: null })).toBeNull();
  });

  test("takes a rendering that shows nothing as an empty description", () => {
    const comment = { author: OTHER_USER, body: "<!-- a -->", bodyHtml: "" };

    expect(issueTextFor(source(comment), VIEWER, (html) => html)?.body).toBe(
      "",
    );
  });

  test("takes an empty body of another user without a rendering", () => {
    expect(text({ author: OTHER_USER, body: "", bodyHtml: null })?.body).toBe(
      "",
    );
  });

  test("does not need the rendering for the viewer's own body", () => {
    expect(text({ bodyHtml: null })?.body).toBe("raw[^x]: y");
  });
});

describe("declineReasonOfErrors", () => {
  test.each([
    ["an empty title", { field: "title", code: "required" }, "title_empty"],
    [
      "a long title",
      { field: "title", code: "too_long", max: 200 },
      "title_too_long",
    ],
    [
      "a long body",
      { field: "description", code: "too_long", max: 10_000 },
      "body_too_long",
    ],
  ] as const)("names %s", (_case, error, reason) => {
    expect(declineReasonOfErrors([error])).toBe(reason);
  });

  test("names nothing for an error that the text does not cause", () => {
    expect(
      declineReasonOfErrors([{ field: "repository", code: "invalid_value" }]),
    ).toBeUndefined();
  });
});

describe("the stored values", () => {
  test("accepts every decline reason it knows", () => {
    expect(isIssueDeclineReason("edited_by_other")).toBe(true);
  });

  test("rejects a decline reason it does not know", () => {
    expect(isIssueDeclineReason("other")).toBe(false);
  });

  test("accepts a disposition it knows", () => {
    expect(isIssueDisposition("declined")).toBe(true);
  });

  test("rejects a disposition it does not know", () => {
    expect(isIssueDisposition("pending")).toBe(false);
  });
});

function product(
  id: string,
  prefix: string | null,
  repositories: readonly { fullName: string; githubId: string | null }[],
) {
  return { id, name: id, issueLabelPrefix: prefix, repositories };
}

describe("issueRoutes", () => {
  test("makes one route for a repository and the label of the factory", () => {
    const routes = issueRoutes(
      [product("p1", null, [{ fullName: "acme/blog", githubId: "R_1" }])],
      "afk",
    );

    expect(routes).toEqual([
      {
        repository: "acme/blog",
        githubId: "R_1",
        labels: [
          {
            label: "afk-agent",
            targets: [{ productId: "p1", repository: "acme/blog" }],
          },
        ],
      },
    ]);
  });

  test("uses the prefix of the product over the prefix of the factory", () => {
    const routes = issueRoutes(
      [product("p1", "shop", [{ fullName: "acme/blog", githubId: "R_1" }])],
      "afk",
    );

    expect(routes.flatMap((route) => route.labels.map((l) => l.label))).toEqual(
      ["shop-agent"],
    );
  });

  test("makes no route for a product with no repository", () => {
    expect(issueRoutes([product("p1", null, [])], "afk")).toEqual([]);
  });

  test("joins the products that share a repository and a label", () => {
    const routes = issueRoutes(
      [
        product("p1", null, [{ fullName: "acme/blog", githubId: "R_1" }]),
        product("p2", "AFK".toLowerCase(), [
          { fullName: "acme/blog", githubId: "R_1" },
        ]),
      ],
      "afk",
    );

    expect(
      routes.flatMap((route) =>
        route.labels.map((l) => l.targets.map((t) => t.productId)),
      ),
    ).toEqual([["p1", "p2"]]);
  });

  test("joins the labels that differ only in case", () => {
    const routes = issueRoutes(
      [
        product("p1", null, [{ fullName: "acme/blog", githubId: "R_1" }]),
        product("p2", "afk", [{ fullName: "acme/blog", githubId: "R_1" }]),
      ],
      "AFK",
    );

    expect(routes.map((route) => route.labels.length)).toEqual([1]);
  });

  test("joins the products that registered the same repository under another case", () => {
    const routes = issueRoutes(
      [
        product("p1", null, [{ fullName: "acme/blog", githubId: null }]),
        product("p2", null, [{ fullName: "Acme/Blog", githubId: null }]),
      ],
      "afk",
    );

    expect(routes).toHaveLength(1);
  });

  test("puts the labels of the products that share a repository into one route", () => {
    const routes = issueRoutes(
      [
        product("p1", null, [{ fullName: "acme/blog", githubId: "R_1" }]),
        product("p2", "shop", [{ fullName: "acme/blog", githubId: "R_1" }]),
      ],
      "afk",
    );

    expect(routes.flatMap((route) => route.labels.map((l) => l.label))).toEqual(
      ["afk-agent", "shop-agent"],
    );
  });

  test("keeps the repositories apart", () => {
    const routes = issueRoutes(
      [
        product("p1", null, [
          { fullName: "acme/blog", githubId: "R_1" },
          { fullName: "acme/shop", githubId: "R_2" },
        ]),
      ],
      "afk",
    );

    expect(routes.map((route) => route.repository)).toEqual([
      "acme/blog",
      "acme/shop",
    ]);
  });

  test("lists a product once even when it registers a repository twice", () => {
    const routes = issueRoutes(
      [
        product("p1", null, [
          { fullName: "acme/blog", githubId: "R_1" },
          { fullName: "acme/blog", githubId: null },
        ]),
      ],
      "afk",
    );

    expect(
      routes.flatMap((route) => route.labels.flatMap((l) => l.targets)),
    ).toHaveLength(1);
  });

  test("takes the GitHub ID of a later product when the first one has none", () => {
    const routes = issueRoutes(
      [
        product("p1", null, [{ fullName: "acme/blog", githubId: null }]),
        product("p2", null, [{ fullName: "acme/blog", githubId: "R_1" }]),
      ],
      "afk",
    );

    expect(routes.map((route) => route.githubId)).toEqual(["R_1"]);
  });

  test("keeps the GitHub ID of the first product that has one", () => {
    const routes = issueRoutes(
      [
        product("p1", null, [{ fullName: "acme/blog", githubId: "R_1" }]),
        product("p2", null, [{ fullName: "Acme/Blog", githubId: null }]),
      ],
      "afk",
    );

    expect(routes.map((route) => route.githubId)).toEqual(["R_1"]);
  });
});

describe("placementOfTargets", () => {
  test("places the item in the only product and its repository", () => {
    expect(
      placementOfTargets([{ productId: "p1", repository: "acme/blog" }]),
    ).toEqual({ productId: "p1", repository: "acme/blog" });
  });

  test("leaves the product and the repository undetermined when several products match", () => {
    expect(
      placementOfTargets([
        { productId: "p1", repository: "acme/blog" },
        { productId: "p2", repository: "acme/blog" },
      ]),
    ).toEqual({ productId: null, repository: null });
  });

  test("leaves the product undetermined when there is no target", () => {
    expect(placementOfTargets([])).toEqual({
      productId: null,
      repository: null,
    });
  });
});

const BLOG_PRODUCT = { productId: "p1", repository: "acme/blog" };
const SHOP_PRODUCT = { productId: "p2", repository: "acme/blog" };

// 2つのプロダクトが、同じリポジトリを、別のラベルで登録している組。
const TWO_LABELS = {
  repository: "acme/blog",
  githubId: "R_1",
  labels: [
    { label: "afk-agent", targets: [BLOG_PRODUCT] },
    { label: "shop-agent", targets: [SHOP_PRODUCT] },
  ],
};

const ONE_LABEL = {
  repository: "acme/blog",
  githubId: "R_1",
  labels: [{ label: "afk-agent", targets: [BLOG_PRODUCT] }],
};

function twoLabels(overrides: Partial<GithubIssue> = {}): GithubIssue {
  return issue({
    labels: ["afk-agent", "shop-agent"],
    events: [
      labeled(at(10), ME, "afk-agent"),
      labeled(at(10), ME, "shop-agent"),
    ],
    ...overrides,
  });
}

describe("judgeIssue", () => {
  test("accepts an Issue with the only label of the route", () => {
    expect(judgeIssue(issue(), VIEWER, ONE_LABEL)).toEqual({
      accepted: true,
      labeledAt: at(10),
      trustedLabeledAt: at(10),
      productId: "p1",
      repository: "acme/blog",
    });
  });

  test("places an Issue with two trusted labels of two products in no product", () => {
    expect(judgeIssue(twoLabels(), VIEWER, TWO_LABELS)).toEqual({
      accepted: true,
      labeledAt: at(10),
      trustedLabeledAt: at(10),
      productId: null,
      repository: null,
    });
  });

  test("places an Issue in the product of the label that the viewer put on when another user put on the other", () => {
    const events = [
      labeled(at(10), ME, "shop-agent"),
      labeled(at(12), OTHER_USER, "afk-agent"),
    ];

    expect(judgeIssue(twoLabels({ events }), VIEWER, TWO_LABELS)).toEqual({
      accepted: true,
      labeledAt: at(12),
      trustedLabeledAt: at(10),
      productId: "p2",
      repository: "acme/blog",
    });
  });

  test("places an Issue in the product of the older label when the newer label cannot be trusted", () => {
    const events = [
      labeled(at(10), ME, "afk-agent"),
      labeled(at(12), BOT, "shop-agent"),
    ];

    expect(judgeIssue(twoLabels({ events }), VIEWER, TWO_LABELS)).toMatchObject(
      { accepted: true, productId: "p1" },
    );
  });

  test("stores the newest label event over all the labels when the newest one is trusted", () => {
    const events = [
      labeled(at(10), ME, "afk-agent"),
      labeled(at(12), ME, "shop-agent"),
    ];

    expect(judgeIssue(twoLabels({ events }), VIEWER, TWO_LABELS)).toEqual(
      expect.objectContaining({ labeledAt: at(12) }),
    );
  });

  test("places an Issue in no product when both labels are trusted at different times", () => {
    const events = [
      labeled(at(10), ME, "afk-agent"),
      labeled(at(12), ME, "shop-agent"),
    ];

    expect(judgeIssue(twoLabels({ events }), VIEWER, TWO_LABELS)).toMatchObject(
      { productId: null },
    );
  });

  test("lists a product once when two trusted labels point at it", () => {
    const route = {
      ...TWO_LABELS,
      labels: [
        { label: "afk-agent", targets: [BLOG_PRODUCT] },
        { label: "shop-agent", targets: [BLOG_PRODUCT] },
      ],
    };

    expect(judgeIssue(twoLabels(), VIEWER, route)).toMatchObject({
      productId: "p1",
    });
  });

  test("ignores a label of the route that the Issue does not carry", () => {
    const events = [labeled(at(10), ME, "afk-agent")];

    expect(judgeIssue(issue({ events }), VIEWER, TWO_LABELS)).toMatchObject({
      accepted: true,
      productId: "p1",
    });
  });

  test("accepts an Issue whose other label has no event that can be read", () => {
    const events = [labeled(at(10), ME, "afk-agent")];

    expect(judgeIssue(twoLabels({ events }), VIEWER, TWO_LABELS)).toEqual({
      accepted: true,
      labeledAt: at(10),
      trustedLabeledAt: at(10),
      productId: "p1",
      repository: "acme/blog",
    });
  });

  test("declines with the reason of the label whose event is the newest", () => {
    const events = [
      labeled(at(10), OTHER_USER, "afk-agent"),
      labeled(at(12), ME, "shop-agent"),
    ];
    const edits = [edit(at(13), OTHER_USER)];

    expect(
      judgeIssue(
        twoLabels({ events, edits, editsTotal: 1 }),
        VIEWER,
        TWO_LABELS,
      ),
    ).toEqual({
      accepted: false,
      reason: "edited_by_other",
      labeledAt: at(12),
      byViewer: true,
    });
  });

  test("declines with the reason of the label that comes first when the events are at the same time", () => {
    const events = [
      labeled(at(10), OTHER_USER, "afk-agent"),
      labeled(at(10), null, "shop-agent"),
    ];

    expect(judgeIssue(twoLabels({ events }), VIEWER, TWO_LABELS)).toEqual({
      accepted: false,
      reason: "labeled_by_other",
      labeledAt: at(10),
      byViewer: false,
    });
  });

  test("declines with the reason of the later label when it has the newer event", () => {
    const events = [
      labeled(at(10), OTHER_USER, "afk-agent"),
      labeled(at(12), null, "shop-agent"),
    ];

    expect(judgeIssue(twoLabels({ events }), VIEWER, TWO_LABELS)).toMatchObject(
      { accepted: false, reason: "unverifiable" },
    );
  });

  test("declines with the reason of the label that has an event when the other has none", () => {
    const events = [labeled(at(11), OTHER_USER, "shop-agent")];

    expect(judgeIssue(twoLabels({ events }), VIEWER, TWO_LABELS)).toEqual({
      accepted: false,
      reason: "labeled_by_other",
      labeledAt: at(11),
      byViewer: false,
    });
  });

  test("keeps the first reason when neither label has an event", () => {
    expect(judgeIssue(twoLabels({ events: [] }), VIEWER, TWO_LABELS)).toEqual({
      accepted: false,
      reason: "unverifiable",
      labeledAt: null,
      byViewer: false,
    });
  });

  test("keeps the reason of the earlier label when the later one has no event", () => {
    const events = [labeled(at(11), OTHER_USER, "afk-agent")];

    expect(judgeIssue(twoLabels({ events }), VIEWER, TWO_LABELS)).toMatchObject(
      { reason: "labeled_by_other" },
    );
  });

  test("declines an Issue that carries no label of the route", () => {
    expect(judgeIssue(issue({ labels: ["bug"] }), VIEWER, TWO_LABELS)).toEqual({
      accepted: false,
      reason: "label_missing",
      labeledAt: null,
      byViewer: false,
    });
  });

  test("compares the labels of the Issue and the route without regard to case", () => {
    expect(
      judgeIssue(issue({ labels: ["AFK-Agent"] }), VIEWER, ONE_LABEL),
    ).toMatchObject({ accepted: true });
  });
});

describe("issueKindOf", () => {
  test.each([["bug"], ["Bug"], ["BUG"]])(
    "makes an Issue labelled %s a bug",
    (label) => {
      expect(issueKindOf(issue({ labels: [LABEL, label] }))).toBe("bug");
    },
  );

  test.each([
    { name: "no other label", labels: [LABEL] },
    { name: "an enhancement", labels: [LABEL, "enhancement"] },
    { name: "a label that only contains the word", labels: ["not a bug"] },
  ])("keeps the default kind for an Issue with $name", ({ labels }) => {
    expect(issueKindOf(issue({ labels }))).toBe("feature");
  });
});

describe("newestLabelTime", () => {
  test("returns the newest event over the labels that the Issue carries", () => {
    const events = [
      labeled(at(10), ME, "afk-agent"),
      labeled(at(12), OTHER_USER, "shop-agent"),
    ];

    expect(newestLabelTime(twoLabels({ events }), TWO_LABELS)).toEqual(at(12));
  });

  test("does not count a label that the Issue does not carry", () => {
    const events = [
      labeled(at(10), ME, "afk-agent"),
      labeled(at(12), ME, "shop-agent"),
    ];

    expect(
      newestLabelTime(issue({ events, labels: ["afk-agent"] }), TWO_LABELS),
    ).toEqual(at(10));
  });

  test("returns null when no event can be read", () => {
    expect(newestLabelTime(issue({ events: [] }), TWO_LABELS)).toBeNull();
  });

  test("agrees with the time that judgeIssue stores", () => {
    const events = [
      labeled(at(10), ME, "afk-agent"),
      labeled(at(12), OTHER_USER, "shop-agent"),
    ];
    const verdict = judgeIssue(twoLabels({ events }), VIEWER, TWO_LABELS);

    expect(verdict.labeledAt).toEqual(
      newestLabelTime(twoLabels({ events }), TWO_LABELS),
    );
  });
});

describe("orderByLabelTime", () => {
  const time = (entry: { at: Date | null }) => entry.at;

  test("puts the oldest label time first", () => {
    const entries = [
      { name: "c", at: at(12) },
      { name: "a", at: at(10) },
      { name: "b", at: at(11) },
    ];

    expect(orderByLabelTime(entries, time).map(({ name }) => name)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  test("keeps the order that was read for the same time, and puts an unknown or invalid time last", () => {
    const entries = [
      { name: "x", at: null },
      { name: "b", at: at(10) },
      { name: "z", at: new Date(Number.NaN) },
      { name: "y", at: null },
      { name: "a", at: at(10) },
    ];

    expect(orderByLabelTime(entries, time).map(({ name }) => name)).toEqual([
      "b",
      "a",
      "x",
      "z",
      "y",
    ]);
  });
});
