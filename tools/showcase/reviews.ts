/**
 * PR のレビューの項目の見本。
 *
 * ラベルを付けた PR から、ファクトリーが足すレビューの項目と、その実行の結果(レビュー報告)と、
 * GitHub への投稿の記録を、終わった形で足す。報告の中身は、レビューの見本(`tools/fakes/review-fixtures.ts`)と同じである。
 * 動いているレビューと、投稿の見張りが GitHub へ書く過程は足さない。
 */

import { fakeNodeId } from "@tools/fakes/fake-gh";
import {
  REVIEW_FIXTURE_KEYS,
  REVIEW_ITEM_TITLES,
  REVIEW_PULL_REQUESTS,
  reviewOutputFor,
  reviewTriageFor,
} from "@tools/fakes/review-fixtures";

import type { ReviewMode } from "@/server/domain/pull-request-review";
import { toReviewReport } from "@/server/domain/pull-request-review";
import type {
  ReviewPostReason,
  ReviewPostState,
} from "@/server/domain/review-post";
import { pullRequestReviewPosts } from "@/server/infrastructure/db/schema";
import { createSqlitePullRequestIntakeStore } from "@/server/infrastructure/db/sqlite-pull-request-intake-store";
import { createSqlitePullRequestReviewStore } from "@/server/infrastructure/db/sqlite-pull-request-review-store";

import { type ShowcaseContext, stableId } from "./context";

type FixtureKey = (typeof REVIEW_FIXTURE_KEYS)[number];

const SHA = (seed: string) => seed.repeat(40).slice(0, 40);

/** 投稿の記録の見本。省くと、投稿の記録を持たない。 */
type PostSeed = {
  readonly state: ReviewPostState;
  readonly reason: ReviewPostReason | null;
  readonly draft: boolean;
};

/** レビューの項目1つ分の値。 */
type ReviewSeed = {
  readonly mode: ReviewMode;
  readonly post?: PostSeed;
  /**
   * 項目の終わり方。省くと、結果を読んでもらう確認待ち(`reported`)のまま残す。
   * `rereview` は、着手待ちへ戻し、再レビューを待たせる。
   */
  readonly end?: "review_clean" | "pr_merged" | "rereview";
};

/** 見本の PR の1件。 */
type PullRequestSeed = {
  readonly id: string;
  readonly repository: string;
  readonly number: number;
  readonly labeledAt: string;
};

const REVIEWS: Readonly<Record<FixtureKey, ReviewSeed>> = {
  findings: {
    mode: "executing",
    post: { state: "posted", reason: null, draft: false },
  },
  readOnly: {
    mode: "read_only",
    post: { state: "posted_draft", reason: null, draft: true },
  },
  waiting: {
    mode: "read_only",
    post: { state: "waiting_pending_review", reason: null, draft: true },
  },
  held: {
    mode: "read_only",
    post: { state: "held", reason: "reads_outside", draft: true },
  },
  off: { mode: "executing" },
  factoryDraft: {
    mode: "read_only",
    post: {
      state: "waiting_pending_review",
      reason: "factory_draft",
      draft: true,
    },
  },
  discarded: {
    mode: "read_only",
    post: { state: "discarded", reason: null, draft: true },
  },
  stopped: {
    mode: "executing",
    post: { state: "posted", reason: null, draft: false },
  },
  unconfirmed: {
    mode: "read_only",
    post: { state: "held", reason: "reads_unconfirmed", draft: true },
  },
  capped: {
    mode: "executing",
    post: { state: "posted", reason: null, draft: false },
  },
  clean: {
    mode: "executing",
    post: { state: "posted", reason: null, draft: false },
    end: "review_clean",
  },
};

const KEY_NAMES: Readonly<Record<FixtureKey, string>> = {
  findings: "review-result",
  readOnly: "review-read-only",
  waiting: "review-waiting",
  held: "review-held",
  off: "review-off",
  factoryDraft: "review-factory-draft",
  discarded: "review-discarded",
  stopped: "review-stopped",
  unconfirmed: "review-unconfirmed",
  capped: "review-capped",
  clean: "review-clean",
};

// 偽の claude のレビューの見本(`review-fixtures.ts`)のほかに足す、レビューの項目。
const EXTRA_REVIEWS = [
  {
    key: "review-pending",
    title: "acme/store-web#76 のレビュー",
    pullRequest: {
      id: "PR_store_web_76",
      repository: "acme/store-web",
      number: 76,
      labeledAt: "2026-12-02T11:10:00.000Z",
    },
    seed: { mode: "executing", end: "rereview" },
    outputTitle: REVIEW_ITEM_TITLES.findings,
  },
  {
    key: "review-finished",
    title: "acme/store-web#77 のレビュー",
    pullRequest: {
      id: "PR_store_web_77",
      repository: "acme/store-web",
      number: 77,
      labeledAt: "2026-12-02T11:20:00.000Z",
    },
    seed: {
      mode: "executing",
      post: { state: "posted", reason: null, draft: false },
      end: "pr_merged",
    },
    outputTitle: REVIEW_ITEM_TITLES.clean,
  },
] as const satisfies readonly {
  readonly key: string;
  readonly title: string;
  readonly pullRequest: PullRequestSeed;
  readonly seed: ReviewSeed;
  readonly outputTitle: string;
}[];

/** 足すレビュー1件の値。 */
type ReviewEntry = {
  readonly key: string;
  readonly title: string;
  readonly pullRequest: PullRequestSeed;
  readonly seed: ReviewSeed;
  /** 報告の中身を選ぶ題。偽の claude のレビューの見本(`review-fixtures.ts`)の題と同じにする。 */
  readonly outputTitle: string;
};

function reviewEntries(): readonly ReviewEntry[] {
  return [
    ...REVIEW_FIXTURE_KEYS.map((fixtureKey): ReviewEntry => ({
      key: KEY_NAMES[fixtureKey],
      title: REVIEW_ITEM_TITLES[fixtureKey],
      pullRequest: REVIEW_PULL_REQUESTS[fixtureKey],
      seed: REVIEWS[fixtureKey],
      outputTitle: REVIEW_ITEM_TITLES[fixtureKey],
    })),
    ...EXTRA_REVIEWS,
  ];
}

/**
 * レビューの項目を足す。
 *
 * @param context 見本を書く道具。
 */
export function seedReviews(context: ShowcaseContext): void {
  const { move, addRun, ago, db } = context;
  const intake = createSqlitePullRequestIntakeStore(db);
  const reviews = createSqlitePullRequestReviewStore(db);

  reviewEntries().forEach(
    ({ key, title, pullRequest: fixture, seed, outputTitle }, index) => {
      const agoMinutes = 60 * 3 + index * 25;
      const url = `https://github.com/${fixture.repository}/pull/${fixture.number}`;
      const item = context.newItem(key, {
        title,
        kind: "review",
        description: "",
        repository: fixture.repository,
        source: "github_pull_request",
        createdAgoMinutes: agoMinutes + 30,
      });
      const outcome = intake.addItem({
        item,
        pullRequest: {
          id: fixture.id,
          repository: fixture.repository,
          repositoryId: fakeNodeId(fixture.repository),
          number: fixture.number,
          url,
        },
        triggeredAt: new Date(fixture.labeledAt),
        headSha: SHA("1"),
        at: item.createdAt,
      });
      if (outcome !== "added") throw new Error(`Could not add review ${key}`);
      context.register(key, item.id);

      const runKey = `${key}-1`;
      const triage = reviewTriageFor(outputTitle);
      const executing = seed.mode === "executing" && triage.safeToExecute;
      const stopReason =
        seed.mode === "executing" && !triage.safeToExecute
          ? triage.reason
          : null;
      const report = toReviewReport(
        { ...reviewOutputFor(outputTitle), ranPrCode: executing },
        {
          headSha: SHA("1"),
          mode: seed.mode,
          executed: executing,
          ranCommand: executing,
          stopReason,
          ciFailed: false,
          aspects: ["acceptance", "impact"],
        },
      );
      if (report === undefined) throw new Error(`No review report for ${key}`);
      addRun(key, runKey, {
        repository: fixture.repository,
        branch: `review/${fixture.number}`,
        startedAgoMinutes: agoMinutes,
        durationMinutes: 7,
        result: "succeeded",
        phase: "reporting",
        costUsd: 0.7,
        changes: { reviewReport: report, prNumber: fixture.number, prUrl: url },
      });
      move(key, "todo", "running", {
        reason: "start",
        agoMinutes,
        runKey,
      });
      move(key, "running", "reported", {
        reason: "reported",
        agoMinutes: agoMinutes - 7,
        runKey,
      });
      const reviewId = stableId("review", key);
      reviews.record({
        id: reviewId,
        pullRequestId: fixture.id,
        runId: context.runId(runKey),
        headSha: SHA("1"),
        viewerLogin: "kumo-labs",
        configSha: SHA("2"),
        mode: seed.mode,
        trigger: "label",
        draftPolicy: "others",
        createdAt: ago(agoMinutes),
      });
      reviews.settle(context.runId(runKey), {
        executed: executing,
        stopReason,
      });
      if (seed.post !== undefined) {
        const posted =
          seed.post.state === "posted" || seed.post.state === "posted_draft";
        db.insert(pullRequestReviewPosts)
          .values({
            id: stableId("review-post", key),
            reviewId,
            state: seed.post.state,
            reason: seed.post.reason,
            attempts: posted ? 1 : 0,
            draft: seed.post.draft,
            githubReviewId: posted ? 9000 + index : null,
            githubNodeId: posted ? `PRR_showcase_${index}` : null,
            reviewUrl: posted
              ? `${url}#pullrequestreview-${9000 + index}`
              : null,
            statusState: null,
            commentsRead: false,
            inlineFindings: null,
            headMoved: null,
            updatedAt: ago(agoMinutes - 8),
          })
          .run();
      }
      if (seed.end === "rereview") {
        move(key, "reported", "todo", {
          reason: "rereview",
          agoMinutes: agoMinutes - 9,
        });
      } else if (seed.end !== undefined) {
        move(key, "reported", "done", {
          reason: seed.end,
          agoMinutes: agoMinutes - 9,
        });
      }
    },
  );
}
