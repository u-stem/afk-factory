import { describe, expect, test } from "bun:test";

import { getTableName } from "drizzle-orm";
import { getTableConfig, SQLiteSyncDialect } from "drizzle-orm/sqlite-core";

import {
  auditDefects,
  auditProposals,
  auditProposalSightings,
  auditProposalWorkItems,
  audits,
  awayPeriods,
  changeRequestEntries,
  changeRequests,
  ciRepairs,
  designRedos,
  githubComments,
  githubIssueClosures,
  githubIssueLeftovers,
  githubIssueNotices,
  githubIssues,
  githubPosts,
  githubPullRequests,
  improvementProposals,
  inputRequests,
  internalErrorCounts,
  internalErrorSurges,
  phonePushSubscriptions,
  prClaimChecks,
  prePrLaterResolutions,
  prePrReviewCoordinations,
  prePrReviewFixes,
  prePrReviewReaders,
  prePrReviews,
  products,
  pullRequestReviewComments,
  pullRequestReviewPosts,
  pullRequestReviewReplies,
  pullRequestReviews,
  pullRequestReviewThreadResolves,
  repositories,
  requirementsRedos,
  reviewFindingHandoffs,
  reviewHandoffs,
  runApiCalls,
  runDesignMockups,
  runDesignOverviews,
  runDesignRefutations,
  runDesigns,
  runLaunches,
  runMockupRevisions,
  runMutationTests,
  runRecordings,
  runRequirements,
  runs,
  runScreenshots,
  runSessions,
  scheduledCheckProblems,
  scheduledCheckResults,
  scheduledChecks,
  settingChanges,
  workItemImageFailures,
  workItemImages,
  workItemOverviews,
  workItems,
  workItemSplitChildren,
  workItemSplits,
  workItemStatusChanges,
} from "@/server/infrastructure/db/schema";

// 表の定義のうち、生成したマイグレーションの差分に現れない決まりを確かめる。
// 決まりの理由は docs/development/database.md の「列と制約の決まり」にある。
describe("schema", () => {
  test("stops the delete of a product or a repository that has a scheduled check", () => {
    const { foreignKeys } = getTableConfig(scheduledChecks);

    expect(
      foreignKeys.map((key) => [
        getTableName(key.reference().foreignTable),
        key.onDelete,
      ]),
    ).toEqual([
      ["products", undefined],
      ["repositories", undefined],
    ]);
  });

  test("stops the delete of an audit or a task that a defect points at", () => {
    const { foreignKeys } = getTableConfig(auditDefects);

    expect(
      foreignKeys.map((key) => [
        getTableName(key.reference().foreignTable),
        key.onDelete,
      ]),
    ).toEqual([
      ["work_items", undefined],
      ["work_items", undefined],
    ]);
  });

  test.each([
    ["a problem", scheduledCheckProblems, ["products"]],
    ["a result", scheduledCheckResults, []],
  ])(
    "stops the delete of a row that has %s of a scheduled check",
    (_case, table, others) => {
      const { foreignKeys } = getTableConfig(table);

      expect(
        foreignKeys.map((key) => [
          getTableName(key.reference().foreignTable),
          key.onDelete,
        ]),
      ).toEqual([
        ["repositories", undefined],
        ...others.map((name) => [name, undefined]),
        ["work_items", undefined],
      ]);
    },
  );

  test("allows one open away through a unique index on the open rows", () => {
    const { indexes } = getTableConfig(awayPeriods);

    expect(
      indexes
        .filter((index) => index.config.name === "away_periods_open_unique")
        .map((index) => [
          index.config.unique,
          index.config.where !== undefined,
        ]),
    ).toEqual([[true, true]]);
  });

  test("allows one open surge of internal errors through a unique index on the open rows", () => {
    const { indexes } = getTableConfig(internalErrorSurges);

    expect(
      indexes.map((index) => [
        index.config.name,
        index.config.unique,
        index.config.where !== undefined,
      ]),
    ).toEqual([["internal_error_surges_open_unique", true, true]]);
  });

  test("refers to the item, the run and the change request from a failed CI", () => {
    const { foreignKeys } = getTableConfig(ciRepairs);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items", "runs", "change_requests"]);
  });

  test("refers to the products from the repositories", () => {
    const { foreignKeys } = getTableConfig(repositories);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["products"]);
  });

  test("refers to the products and the work items from the work items", () => {
    const { foreignKeys } = getTableConfig(workItems);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["products", "work_items"]);
  });

  test("indexes the column of the work items that refers to the work items", () => {
    const { indexes } = getTableConfig(workItems);

    expect(
      indexes
        .filter((index) => index.config.name === "work_items_caused_by_idx")
        .map((index) =>
          index.config.columns.map((column) =>
            "name" in column ? column.name : undefined,
          ),
        ),
    ).toEqual([["caused_by_work_item_id"]]);
  });

  test.each([
    ["the images", workItemImages],
    ["the images that could not be taken in", workItemImageFailures],
    ["the overview of the description", workItemOverviews],
  ])("stops the delete of a work item that has a row of %s", (_case, table) => {
    const { foreignKeys } = getTableConfig(table);

    expect(
      foreignKeys.map((key) => [
        getTableName(key.reference().foreignTable),
        key.onDelete,
      ]),
    ).toEqual([["work_items", undefined]]);
  });

  test("indexes the column of the images that refers to the work items", () => {
    const { indexes } = getTableConfig(workItemImages);

    expect(
      indexes.map((index) =>
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ),
    ).toEqual([["work_item_id"]]);
  });

  test("keys the failures of the images by the work item and the reason, the work item first", () => {
    const { primaryKeys } = getTableConfig(workItemImageFailures);

    expect(
      primaryKeys.map((key) => key.columns.map((column) => column.name)),
    ).toEqual([["work_item_id", "reason"]]);
  });

  test("refers to the work items and the runs from the splits", () => {
    const { foreignKeys } = getTableConfig(workItemSplits);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items", "runs"]);
  });

  test("indexes the column of the splits that refers to the runs", () => {
    const { indexes } = getTableConfig(workItemSplits);

    expect(
      indexes.map((index) =>
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ),
    ).toEqual([["run_id"]]);
  });

  test("refers to the work items and the splits from the children of a split", () => {
    const { foreignKeys } = getTableConfig(workItemSplitChildren);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items", "work_item_splits"]);
  });

  test("indexes the column of the children of a split that refers to the splits", () => {
    const { indexes } = getTableConfig(workItemSplitChildren);

    expect(
      indexes.map((index) =>
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ),
    ).toEqual([["parent_id"]]);
  });

  test("refers to the phones from their subscriptions to the notifications", () => {
    const { foreignKeys } = getTableConfig(phonePushSubscriptions);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["phones"]);
  });

  test("refers to the work items and the runs from the runs", () => {
    const { foreignKeys } = getTableConfig(runs);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items", "runs", "runs"]);
  });

  test("indexes the columns of the runs that refer to the runs", () => {
    const { indexes } = getTableConfig(runs);

    expect(
      indexes
        .filter((index) =>
          ["runs_origin_run_id_idx", "runs_continues_run_id_idx"].includes(
            index.config.name,
          ),
        )
        .map((index) =>
          index.config.columns.map((column) =>
            "name" in column ? column.name : undefined,
          ),
        ),
    ).toEqual([["origin_run_id"], ["continues_run_id"]]);
  });

  test("refers to the runs from the extra agent sessions", () => {
    const { foreignKeys } = getTableConfig(runSessions);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("keys the extra agent sessions by the run and the role, the run first", () => {
    const { primaryKeys } = getTableConfig(runSessions);

    expect(
      primaryKeys.map((key) => key.columns.map((column) => column.name)),
    ).toEqual([["run_id", "role"]]);
  });

  test("keys the counts of the internal errors by the hour, the place and the kind, the hour first", () => {
    const { primaryKeys } = getTableConfig(internalErrorCounts);

    expect(
      primaryKeys.map((key) => key.columns.map((column) => column.name)),
    ).toEqual([["bucket_start", "source", "kind"]]);
  });

  test("refers to the runs from the launches of the agent", () => {
    const { foreignKeys } = getTableConfig(runLaunches);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("indexes the launches of the agent by the run", () => {
    const { indexes } = getTableConfig(runLaunches);

    expect(
      indexes.map((index) =>
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ),
    ).toEqual([["run_id"]]);
  });

  test("refers to the runs from the model call records", () => {
    const { foreignKeys } = getTableConfig(runApiCalls);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("indexes the model call records by the run and by the launch and sequence", () => {
    const { indexes } = getTableConfig(runApiCalls);

    expect(
      indexes.map((index) => [
        index.config.unique,
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ]),
    ).toEqual([
      [false, ["run_id"]],
      [true, ["launch_key", "sequence"]],
    ]);
  });

  test("refers to the runs from the pre-PR reviews", () => {
    const { foreignKeys } = getTableConfig(prePrReviews);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("refers to the runs from the fixes of the pre-PR review findings", () => {
    const { foreignKeys } = getTableConfig(prePrReviewFixes);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("keys the fixes of the pre-PR review findings by the run and the head commit, the run first", () => {
    const { primaryKeys } = getTableConfig(prePrReviewFixes);

    expect(
      primaryKeys.map((key) => key.columns.map((column) => column.name)),
    ).toEqual([["run_id", "head_sha"]]);
  });

  test.each([
    ["readers", prePrReviewReaders, ["run_id", "head_sha", "reader_index"]],
    ["coordinations", prePrReviewCoordinations, ["run_id", "head_sha"]],
  ] as const)(
    "refers to the runs from the %s of the pre-PR reviews, and keys them by the run first",
    (_name, table, columns) => {
      const { foreignKeys, primaryKeys } = getTableConfig(table);

      expect([
        foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
        primaryKeys.map((key) => key.columns.map((column) => column.name)),
      ]).toEqual([["runs"], [[...columns]]]);
    },
  );

  test("refers to the runs from the later resolutions of the pre-PR review findings", () => {
    const { foreignKeys } = getTableConfig(prePrLaterResolutions);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("keys the later resolutions by the run, the reviewed commit and the finding, the run first", () => {
    const { primaryKeys } = getTableConfig(prePrLaterResolutions);

    expect(
      primaryKeys.map((key) => key.columns.map((column) => column.name)),
    ).toEqual([["run_id", "head_sha", "finding"]]);
  });

  test("refers to the runs from the mutation tests", () => {
    const { foreignKeys } = getTableConfig(runMutationTests);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("keys the mutation tests by the run and the head commit, the run first", () => {
    const { primaryKeys } = getTableConfig(runMutationTests);

    expect(
      primaryKeys.map((key) => key.columns.map((column) => column.name)),
    ).toEqual([["run_id", "head_sha"]]);
  });

  test("refers to the runs from the recordings", () => {
    const { foreignKeys } = getTableConfig(runRecordings);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("refers to the runs from the screenshots, but not to the run of the mockup", () => {
    const { foreignKeys } = getTableConfig(runScreenshots);

    expect(
      foreignKeys.map((key) =>
        key.reference().columns.map((column) => column.name),
      ),
    ).toEqual([["run_id"]]);
  });

  test("refers to the runs from the claim checks", () => {
    const { foreignKeys } = getTableConfig(prClaimChecks);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("keys the pre-PR reviews by the run and the head commit, the run first", () => {
    const { primaryKeys } = getTableConfig(prePrReviews);

    expect(
      primaryKeys.map((key) => key.columns.map((column) => column.name)),
    ).toEqual([["run_id", "head_sha"]]);
  });

  test("refers to nothing from the setting changes, so that they outlive the rows they changed", () => {
    const { foreignKeys } = getTableConfig(settingChanges);

    expect(foreignKeys).toEqual([]);
  });

  test("indexes the setting changes by the time of the change", () => {
    const { indexes } = getTableConfig(settingChanges);

    expect(
      indexes.map((index) =>
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ),
    ).toEqual([["changed_at"]]);
  });

  test("refers to the work items only, not to the runs, from the audits", () => {
    const { foreignKeys } = getTableConfig(audits);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items"]);
  });

  test("allows one audit for a pull request, by a unique index on the run", () => {
    const { indexes } = getTableConfig(audits);

    expect(
      indexes.map((index) => [
        index.config.unique,
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ]),
    ).toEqual([[true, ["run_id"]]]);
  });

  test("refers to the work items and the proposals from the sightings of a proposal", () => {
    const { foreignKeys } = getTableConfig(auditProposalSightings);

    expect(
      foreignKeys
        .map((key) => getTableName(key.reference().foreignTable))
        .sort(),
    ).toEqual(["audit_proposals", "work_items"]);
  });

  test("keys a sighting by the audit and the position of the finding", () => {
    const { primaryKeys } = getTableConfig(auditProposalSightings);

    expect(
      primaryKeys.map((key) => key.columns.map((column) => column.name)),
    ).toEqual([["work_item_id", "finding_index"]]);
  });

  test("indexes the proposal of a sighting, which is a child column of a foreign key", () => {
    const { indexes } = getTableConfig(auditProposalSightings);

    expect(
      indexes.map((index) =>
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ),
    ).toEqual([["proposal_number"]]);
  });

  test("refers to the work items and the proposals from the links of a proposal", () => {
    const { foreignKeys } = getTableConfig(auditProposalWorkItems);

    expect(
      foreignKeys
        .map((key) => getTableName(key.reference().foreignTable))
        .sort(),
    ).toEqual(["audit_proposals", "work_items"]);
  });

  test("keys a link by the work item, so that an item has one link", () => {
    const { columns } = getTableConfig(auditProposalWorkItems);

    expect(
      columns.filter((column) => column.primary).map((column) => column.name),
    ).toEqual(["work_item_id"]);
  });

  test("indexes the proposal of a link, which is a child column of a foreign key", () => {
    const { indexes } = getTableConfig(auditProposalWorkItems);

    expect(
      indexes.map((index) =>
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ),
    ).toEqual([["proposal_number"]]);
  });

  test("refers to no table from the proposals, which outlive the audits", () => {
    expect(getTableConfig(auditProposals).foreignKeys).toEqual([]);
  });

  test("refers to the runs from the designs", () => {
    const { foreignKeys } = getTableConfig(runDesigns);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("refers to the runs from the mockups of a design", () => {
    const { foreignKeys } = getTableConfig(runDesignMockups);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("refers to the runs from the overviews of a design", () => {
    const { foreignKeys } = getTableConfig(runDesignOverviews);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("refers to the runs from the revisions of a mockup", () => {
    const { foreignKeys } = getTableConfig(runMockupRevisions);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("refers to the runs from the refutations of a design", () => {
    const { foreignKeys } = getTableConfig(runDesignRefutations);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("refers to the runs twice from the redos of a design, by the new run and by the previous run", () => {
    const { foreignKeys } = getTableConfig(designRedos);

    expect(
      foreignKeys.map((key) => key.reference().columns.map((c) => c.name)),
    ).toEqual([["run_id"], ["previous_run_id"]]);
  });

  test("redoes the design of a run only once, by a unique column for the previous run", () => {
    const { columns } = getTableConfig(designRedos);

    expect(
      columns.filter((column) => column.isUnique).map((column) => column.name),
    ).toEqual(["previous_run_id"]);
  });

  test("refers to the runs from the requirements", () => {
    const { foreignKeys } = getTableConfig(runRequirements);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("refers to the runs twice from the redos of requirements, by the new run and by the previous run", () => {
    const { foreignKeys } = getTableConfig(requirementsRedos);

    expect(
      foreignKeys.map((key) => key.reference().columns.map((c) => c.name)),
    ).toEqual([["run_id"], ["previous_run_id"]]);
  });

  test("redoes the requirements of a run only once, by a unique column for the previous run", () => {
    const { columns } = getTableConfig(requirementsRedos);

    expect(
      columns.filter((column) => column.isUnique).map((column) => column.name),
    ).toEqual(["previous_run_id"]);
  });

  test("keys the requirements by the run alone", () => {
    const { columns } = getTableConfig(runRequirements);

    expect(
      columns.filter((column) => column.primary).map((column) => column.name),
    ).toEqual(["run_id"]);
  });

  test("keys the designs by the run alone", () => {
    const { columns } = getTableConfig(runDesigns);

    expect(
      columns.filter((column) => column.primary).map((column) => column.name),
    ).toEqual(["run_id"]);
  });

  test("refers to the work items from the improvement proposals", () => {
    const { foreignKeys } = getTableConfig(improvementProposals);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items"]);
  });

  test("refers to the work items and the runs from the input requests", () => {
    const { foreignKeys } = getTableConfig(inputRequests);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items", "runs", "runs"]);
  });

  test("indexes the input requests by the work item, and lets a run have one stop and one continuation", () => {
    const { indexes } = getTableConfig(inputRequests);

    expect(
      indexes.map((index) => [
        index.config.name,
        index.config.unique,
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ]),
    ).toEqual([
      ["input_requests_work_item_id_idx", false, ["work_item_id"]],
      ["input_requests_run_id_unique", true, ["run_id"]],
      [
        "input_requests_continuation_run_id_unique",
        true,
        ["continuation_run_id"],
      ],
      ["input_requests_open_work_item_unique", true, ["work_item_id"]],
    ]);
  });

  test("embeds no values in the condition of the partial index of the open stops", () => {
    const dialect = new SQLiteSyncDialect();
    const index = getTableConfig(inputRequests).indexes.find(
      (entry) => entry.config.name === "input_requests_open_work_item_unique",
    );

    expect(
      index?.config.where && dialect.sqlToQuery(index.config.where).params,
    ).toEqual([]);
  });

  test("refers to the work items and the runs from the status changes", () => {
    const { foreignKeys } = getTableConfig(workItemStatusChanges);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items", "runs"]);
  });

  test("refers to the work items from the Issue records", () => {
    const { foreignKeys } = getTableConfig(githubIssues);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items"]);
  });

  test("refers to the work items from the pull request records", () => {
    const { foreignKeys } = getTableConfig(githubPullRequests);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items"]);
  });

  test("lets a work item have one pull request record at most", () => {
    const { indexes } = getTableConfig(githubPullRequests);

    expect(
      indexes.map((index) => [index.config.name, index.config.unique]),
    ).toEqual([["github_pull_requests_work_item_id_unique", true]]);
  });

  test("refers to the pull request records and the runs from the reviews", () => {
    const { foreignKeys } = getTableConfig(pullRequestReviews);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["github_pull_requests", "runs"]);
  });

  test("lets a run have one review record, and indexes the reviews by the pull request", () => {
    const { indexes } = getTableConfig(pullRequestReviews);

    expect(
      indexes.map((index) => [index.config.name, index.config.unique]),
    ).toEqual([
      ["pull_request_reviews_run_id_unique", true],
      ["pull_request_reviews_github_node_id_idx", false],
    ]);
  });

  test("refers to the review records from the posts of the reviews", () => {
    const { foreignKeys } = getTableConfig(pullRequestReviewPosts);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["pull_request_reviews"]);
  });

  test("refers to the posts of the reviews from the comments of the reviews", () => {
    const { foreignKeys } = getTableConfig(pullRequestReviewComments);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["pull_request_review_posts"]);
  });

  test("refers to the pull request records and the review records from the replies to the reviews", () => {
    const { foreignKeys } = getTableConfig(pullRequestReviewReplies);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["github_pull_requests", "pull_request_reviews"]);
  });

  test("indexes the replies by the pull request and by the review", () => {
    const { indexes } = getTableConfig(pullRequestReviewReplies);

    expect(
      indexes.map((index) => [index.config.name, index.config.unique]),
    ).toEqual([
      ["pull_request_review_replies_pull_request_id_idx", false],
      ["pull_request_review_replies_review_id_idx", false],
    ]);
  });

  test("refers only to the review records from the resolves of the threads, and keeps the previous review as a raw value", () => {
    const { foreignKeys } = getTableConfig(pullRequestReviewThreadResolves);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["pull_request_reviews"]);
  });

  test("keys the resolves of the threads by the review and the position of the finding", () => {
    const { primaryKeys } = getTableConfig(pullRequestReviewThreadResolves);

    expect(
      primaryKeys.map((key) => key.columns.map((column) => column.name)),
    ).toEqual([["review_id", "finding_index"]]);
  });

  test("refers to the work items and the runs from the change requests", () => {
    const { foreignKeys } = getTableConfig(changeRequests);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["work_items", "runs", "runs"]);
  });

  test("refers to the change requests from the change request entries", () => {
    const { foreignKeys } = getTableConfig(changeRequestEntries);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["change_requests"]);
  });

  test("refers to the entries and the runs from the findings handed off", () => {
    const { foreignKeys } = getTableConfig(reviewFindingHandoffs);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["change_request_entries", "runs"]);
  });

  test("refers to the runs from the decisions of the hand-off and of the re-review after a fix", () => {
    const { foreignKeys } = getTableConfig(reviewHandoffs);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs", "runs"]);
  });

  test("does not make the finding of a review unique, so that a failed run can carry it over", () => {
    const index = getTableConfig(reviewFindingHandoffs).indexes.find(
      (entry) =>
        entry.config.name === "review_finding_handoffs_run_finding_idx",
    );

    expect(index?.config.unique).toBe(false);
  });

  test("indexes the pull request number of the runs", () => {
    const index = getTableConfig(runs).indexes.find(
      (entry) => entry.config.name === "runs_pr_number_idx",
    );

    expect(
      index?.config.columns.map((column) =>
        "name" in column ? column.name : undefined,
      ),
    ).toEqual(["pr_number"]);
  });

  test("refers to the runs from the ledger of the GitHub comments", () => {
    const { foreignKeys } = getTableConfig(githubComments);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["runs"]);
  });

  test("refers to the change requests and their entries from the post records", () => {
    const { foreignKeys } = getTableConfig(githubPosts);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["change_requests", "change_request_entries"]);
  });

  test("refers to the Issue records from the notices that were told", () => {
    const { foreignKeys } = getTableConfig(githubIssueNotices);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["github_issues"]);
  });

  test("refers to the Issue records from the plans to close them", () => {
    const { foreignKeys } = getTableConfig(githubIssueClosures);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["github_issues"]);
  });

  test("refers to the Issue records from the checks for the Issues left open", () => {
    const { foreignKeys } = getTableConfig(githubIssueLeftovers);

    expect(
      foreignKeys.map((key) => getTableName(key.reference().foreignTable)),
    ).toEqual(["github_issues"]);
  });

  test("identifies a notice that was told by the Issue and the reason", () => {
    const { primaryKeys } = getTableConfig(githubIssueNotices);

    expect(
      primaryKeys.flatMap((key) => key.columns.map((column) => column.name)),
    ).toEqual(["github_node_id", "reason"]);
  });

  test("identifies a GitHub comment by its kind and its node ID", () => {
    const { primaryKeys } = getTableConfig(githubComments);

    expect(
      primaryKeys.flatMap((key) => key.columns.map((column) => column.name)),
    ).toEqual(["kind", "github_node_id"]);
  });

  test.each([
    ["repositories", repositories, [undefined]],
    ["work_items", workItems, [undefined]],
    ["runs", runs, [undefined, undefined, undefined]],
    ["work_item_status_changes", workItemStatusChanges, [undefined, undefined]],
    ["change_requests", changeRequests, [undefined, undefined, undefined]],
    ["github_comments", githubComments, [undefined]],
    ["github_posts", githubPosts, [undefined, undefined]],
    ["github_issue_notices", githubIssueNotices, [undefined]],
    ["github_issue_closures", githubIssueClosures, [undefined]],
    ["github_issue_leftovers", githubIssueLeftovers, [undefined]],
    ["github_pull_requests", githubPullRequests, [undefined]],
    ["pull_request_reviews", pullRequestReviews, [undefined, undefined]],
    ["pull_request_review_posts", pullRequestReviewPosts, [undefined]],
    ["pull_request_review_comments", pullRequestReviewComments, [undefined]],
    [
      "pull_request_review_replies",
      pullRequestReviewReplies,
      [undefined, undefined],
    ],
    [
      "pull_request_review_thread_resolves",
      pullRequestReviewThreadResolves,
      [undefined],
    ],
    ["input_requests", inputRequests, [undefined, undefined, undefined]],
  ] as const)(
    "gives the foreign keys no ON DELETE action (%s)",
    (_case, table, expected) => {
      const { foreignKeys } = getTableConfig(table);

      expect(foreignKeys.map((key) => key.onDelete)).toEqual([...expected]);
    },
  );

  // 外部キーの子の列の索引。完全に消すときの確かめと、PR を作った実行ごとの数え上げが引く。
  test("indexes the columns of the change requests that refer to the work items and the runs", () => {
    const { indexes } = getTableConfig(changeRequests);

    expect(
      indexes.map((index) => [
        index.config.name,
        index.config.unique,
        index.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ]),
    ).toEqual([
      ["change_requests_work_item_id_idx", false, ["work_item_id"]],
      ["change_requests_origin_run_id_idx", false, ["origin_run_id"]],
      ["change_requests_run_id_unique", true, ["run_id"]],
      ["change_requests_queued_work_item_unique", true, ["work_item_id"]],
    ]);
  });

  test.each([
    ["products", products],
    ["repositories", repositories],
  ] as const)(
    "embeds no values in the conditions of the partial indexes (%s)",
    (_case, table) => {
      const dialect = new SQLiteSyncDialect();
      const { indexes } = getTableConfig(table);

      expect(
        indexes.map(
          (index) =>
            index.config.where && dialect.sqlToQuery(index.config.where).params,
        ),
      ).toEqual([[]]);
    },
  );

  test("embeds no values in the condition of the partial index of the queued requests", () => {
    const dialect = new SQLiteSyncDialect();
    const index = getTableConfig(changeRequests).indexes.find(
      (entry) =>
        entry.config.name === "change_requests_queued_work_item_unique",
    );

    expect(
      index?.config.where && dialect.sqlToQuery(index.config.where).params,
    ).toEqual([]);
  });

  // 5秒ごとの状態の読み出しが引く索引。列の並びは、引き方(等しい列、並べる列の順)に合わせる。
  test.each([
    [
      "runs",
      runs,
      "runs_result_started_at_idx",
      ["result", "started_at", "id"],
    ],
    ["work_items", workItems, "work_items_status_idx", ["status"]],
  ] as const)(
    "indexes the columns the polled reads search by (%s)",
    (_case, table, name, columns) => {
      const index = getTableConfig(table).indexes.find(
        (entry) => entry.config.name === name,
      );

      expect(
        index?.config.columns.map((column) =>
          "name" in column ? column.name : undefined,
        ),
      ).toEqual([...columns]);
    },
  );
});
