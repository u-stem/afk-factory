import { describe, expect, test } from "bun:test";

import { POST_WINDOW_MS } from "@/server/domain/post-attempt";
import { POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS } from "@/server/domain/post-merge";
import { REVIEW_DRAFT_WATCH_MS } from "@/server/domain/review-post";
import { ATTENTION_CONDITIONS } from "@/shared/attention-text";
import { reviewHandoffLine } from "@/shared/review-handoff-text";
import {
  reviewPostFacts,
  type ReviewPostView,
} from "@/shared/review-post-text";

// サーバーは `shared` を import できないので、文に書いた期間は、サーバーの値の写しである。
// 文に書いた数が、サーバーの値と食い違わないことを、ここで確かめる(テストはどの層も import できる)。
// 数と単位は、続けて書く(`docs/development/writing.md` の「全角と半角の間にスペースを置く」)。

const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

const ORIGIN = { number: 18 };

type Post = NonNullable<ReviewPostView["post"]>;

function viewOf(post: Partial<Post>): ReviewPostView {
  return {
    enabled: true,
    trigger: "label",
    followsHeadSha: null,
    rereviewsLeft: 3,
    rereviewLimit: 3,
    lineComments: 2,
    requested: false,
    requestable: false,
    reviewOn: true,
    threadResolves: [],
    readsCheck: "confined",
    readCount: 4,
    unreadFiles: null,
    post: {
      state: "posted",
      reason: null,
      attempts: 1,
      final: false,
      unwatched: false,
      url: null,
      draft: false,
      status: null,
      updatedAt: "2026-12-11T09:00:00.000Z",
      ...post,
    },
  };
}

function postLine(post: Partial<Post>): string {
  return reviewPostFacts(viewOf(post), false).lines.join("\n");
}

const postWindow = `${POST_WINDOW_MS / MS_PER_DAY}日`;
const draftWatch = `${REVIEW_DRAFT_WATCH_MS / MS_PER_DAY}日`;
const ciPending = `${POST_MERGE_CI_PENDING_ATTENTION_AFTER_MS / MS_PER_HOUR}時間`;

describe("the hours the server waits for a CI", () => {
  test("is the one the notification condition says", () => {
    expect(ATTENTION_CONDITIONS.post_merge_problem).toContain(ciPending);
  });
});

describe("the days the server keeps posting a review", () => {
  test.each([
    [
      "an outcome that is not known any more",
      { state: "unknown", reason: "unknown_expired" },
    ],
    [
      "a review that was not posted in time",
      { state: "skipped", reason: "window_expired" },
    ],
    [
      "a review that waited too long",
      { state: "skipped", reason: "waiting_expired" },
    ],
  ] as const)("is the one the sentence for %s says", (_case, post) => {
    expect(postLine(post)).toContain(postWindow);
  });

  test("is the one the sentence for findings that were not handed off says", () => {
    expect(
      reviewHandoffLine({ outcome: "window_expired", findingCount: 2 }, ORIGIN),
    ).toContain(postWindow);
  });

  test("is the one the sentence for a re-review that was not started says", () => {
    expect(
      reviewHandoffLine({ outcome: "handed_off", findingCount: 3 }, ORIGIN, {
        fixRereview: {
          outcome: "window_expired",
          reviewOff: false,
          waiting: null,
        },
      }),
    ).toContain(postWindow);
  });
});

describe("the days the server watches a draft", () => {
  test("is the one the sentence for a draft that is not read back says", () => {
    expect(postLine({ state: "posted_draft", unwatched: true })).toContain(
      draftWatch,
    );
  });
});
