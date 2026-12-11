import { describe, expect, test } from "bun:test";

import type { GithubActor } from "@/server/domain/github-comment";
import type { IssueRoute, LabeledEvent } from "@/server/domain/issue-intake";
import {
  type GithubPullRequest,
  isPullRequestDeclineReason,
  judgePullRequest,
  judgePullRequestTrust,
  reviewTitle,
} from "@/server/domain/pull-request-intake";
import { TITLE_MAX_LENGTH } from "@/server/domain/work-item";

const ME: GithubActor = { kind: "user", id: "U_me" };
const OTHER: GithubActor = { kind: "user", id: "U_other" };
const LABELED_AT = new Date("2026-12-09T10:00:00.000Z");

function labeled(
  overrides: Partial<LabeledEvent> & { label?: string } = {},
): LabeledEvent {
  return {
    kind: "labeled",
    label: "afk-agent",
    at: LABELED_AT,
    actor: ME,
    labelUpdatedAt: new Date("2026-12-01T00:00:00.000Z"),
    ...overrides,
  };
}

function pullRequest(
  overrides: Partial<GithubPullRequest> = {},
): GithubPullRequest {
  return {
    readable: true,
    id: "PR_1",
    number: 31,
    url: "https://github.com/acme/blog/pull/31",
    title: "Add search",
    state: "open",
    labels: ["afk-agent"],
    events: [labeled()],
    ...overrides,
  };
}

describe("judgePullRequestTrust", () => {
  test("trusts a label that the viewer applied to an open pull request", () => {
    expect(judgePullRequestTrust(pullRequest(), "U_me", "afk-agent")).toEqual({
      trusted: true,
      labeledAt: LABELED_AT,
    });
  });

  test("compares the label name without regard to case", () => {
    const result = judgePullRequestTrust(
      pullRequest({
        labels: ["AFK-Agent"],
        events: [labeled({ label: "AFK-agent" })],
      }),
      "U_me",
      "afk-agent",
    );

    expect(result.trusted).toBe(true);
  });

  test.each(["closed", "merged"] as const)(
    "declines a pull request that is %s",
    (state) => {
      expect(
        judgePullRequestTrust(pullRequest({ state }), "U_me", "afk-agent"),
      ).toEqual({
        trusted: false,
        reason: "not_open",
        labeledAt: null,
        byViewer: false,
      });
    },
  );

  test("declines a pull request without the label", () => {
    expect(
      judgePullRequestTrust(
        pullRequest({ labels: ["bug"] }),
        "U_me",
        "afk-agent",
      ),
    ).toEqual({
      trusted: false,
      reason: "label_missing",
      labeledAt: null,
      byViewer: false,
    });
  });

  test("cannot verify a label whose event was not read", () => {
    expect(
      judgePullRequestTrust(pullRequest({ events: [] }), "U_me", "afk-agent"),
    ).toEqual({
      trusted: false,
      reason: "unverifiable",
      labeledAt: null,
      byViewer: false,
    });
  });

  test("cannot verify a label whose definition changed after it was applied", () => {
    const result = judgePullRequestTrust(
      pullRequest({
        events: [
          labeled({ labelUpdatedAt: new Date("2026-12-09T10:00:01.000Z") }),
        ],
      }),
      "U_me",
      "afk-agent",
    );

    expect(result).toEqual({
      trusted: false,
      reason: "unverifiable",
      labeledAt: LABELED_AT,
      byViewer: false,
    });
  });

  test("cannot verify a label applied by nobody who is known", () => {
    expect(
      judgePullRequestTrust(
        pullRequest({ events: [labeled({ actor: null })] }),
        "U_me",
        "afk-agent",
      ),
    ).toEqual({
      trusted: false,
      reason: "unverifiable",
      labeledAt: LABELED_AT,
      byViewer: false,
    });
  });

  test.each([
    ["another user", OTHER],
    ["a bot", { kind: "other" } as const],
  ])("declines a label applied by %s", (_name, actor) => {
    expect(
      judgePullRequestTrust(
        pullRequest({ events: [labeled({ actor })] }),
        "U_me",
        "afk-agent",
      ),
    ).toEqual({
      trusted: false,
      reason: "labeled_by_other",
      labeledAt: LABELED_AT,
      byViewer: false,
    });
  });

  test("looks at the newest event of the label", () => {
    const result = judgePullRequestTrust(
      pullRequest({
        events: [
          labeled({ at: new Date("2026-12-08T10:00:00.000Z"), actor: OTHER }),
          labeled(),
        ],
      }),
      "U_me",
      "afk-agent",
    );

    expect(result.trusted).toBe(true);
  });
});

function route(): IssueRoute {
  return {
    repository: "acme/blog",
    githubId: "R_1",
    labels: [
      {
        label: "afk-agent",
        targets: [{ productId: "p1", repository: "acme/blog" }],
      },
      {
        label: "blog-agent",
        targets: [{ productId: "p2", repository: "acme/blog" }],
      },
    ],
  };
}

describe("judgePullRequest", () => {
  test("accepts a pull request with the trusted label, in the product of the label", () => {
    expect(judgePullRequest(pullRequest(), "U_me", route())).toEqual({
      accepted: true,
      labeledAt: LABELED_AT,
      productId: "p1",
      repository: "acme/blog",
    });
  });

  test("leaves the product open when two labels of two products are trusted", () => {
    const result = judgePullRequest(
      pullRequest({
        labels: ["afk-agent", "blog-agent"],
        events: [labeled(), labeled({ label: "blog-agent" })],
      }),
      "U_me",
      route(),
    );

    expect(result).toMatchObject({
      accepted: true,
      productId: null,
      repository: null,
    });
  });

  test("accepts through the label of the viewer when another person applied a second label", () => {
    const result = judgePullRequest(
      pullRequest({
        labels: ["afk-agent", "blog-agent"],
        events: [labeled(), labeled({ label: "blog-agent", actor: OTHER })],
      }),
      "U_me",
      route(),
    );

    expect(result).toMatchObject({ accepted: true, productId: "p1" });
  });

  test("declines with the reason of the label applied last", () => {
    const result = judgePullRequest(
      pullRequest({ events: [labeled({ actor: OTHER })] }),
      "U_me",
      route(),
    );

    expect(result).toEqual({
      accepted: false,
      reason: "labeled_by_other",
      labeledAt: LABELED_AT,
      byViewer: false,
    });
  });

  test("declines for a missing label when no label of the route is on the pull request", () => {
    const result = judgePullRequest(
      pullRequest({ labels: ["bug"], events: [] }),
      "U_me",
      route(),
    );

    expect(result).toMatchObject({ accepted: false, reason: "label_missing" });
  });
});

describe("reviewTitle", () => {
  test("puts the repository and the number before the title of the pull request", () => {
    expect(
      reviewTitle({ repository: "acme/blog", number: 31, title: "Add search" }),
    ).toBe("acme/blog#31 のレビュー: Add search");
  });

  test("turns line breaks and tabs of the title into spaces and trims it", () => {
    expect(
      reviewTitle({
        repository: "acme/blog",
        number: 31,
        title: " Add\nsearch\tnow ",
      }),
    ).toBe("acme/blog#31 のレビュー: Add search now");
  });

  test("removes invisible characters from the title", () => {
    expect(
      reviewTitle({
        repository: "acme/blog",
        number: 31,
        title: "Add‮ search​",
      }),
    ).toBe("acme/blog#31 のレビュー: Add search");
  });

  test("drops the colon when the title is empty", () => {
    expect(
      reviewTitle({ repository: "acme/blog", number: 31, title: " ​ " }),
    ).toBe("acme/blog#31 のレビュー");
  });

  test("clips a long title with an ellipsis, within the limit of a title", () => {
    const title = reviewTitle({
      repository: "acme/blog",
      number: 31,
      title: "x".repeat(TITLE_MAX_LENGTH * 2),
    });

    expect(Array.from(title)).toHaveLength(TITLE_MAX_LENGTH);
    expect(title.endsWith("…")).toBe(true);
  });

  test("keeps a title that fills the room exactly", () => {
    const prefix = "acme/blog#31 のレビュー: ";
    const title = "x".repeat(TITLE_MAX_LENGTH - Array.from(prefix).length);

    expect(reviewTitle({ repository: "acme/blog", number: 31, title })).toBe(
      `${prefix}${title}`,
    );
  });
});

describe("isPullRequestDeclineReason", () => {
  test.each(["label_missing", "unverifiable", "labeled_by_other", "not_open"])(
    "knows %s",
    (reason) => {
      expect(isPullRequestDeclineReason(reason)).toBe(true);
    },
  );

  test("does not know the reasons of an Issue", () => {
    expect(isPullRequestDeclineReason("edited_by_other")).toBe(false);
  });
});
