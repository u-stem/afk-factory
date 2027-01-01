import {
  and,
  type Column,
  eq,
  gte,
  inArray,
  lte,
  not,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";

import { JST_OFFSET_MS } from "@/server/domain/metrics-series";
import { REVIEW_FLAG_KINDS } from "@/server/domain/review-flags";
import { DECISION_PAUSE_REASONS, type RunResult } from "@/server/domain/run";
import {
  type FilterCaution,
  type FilterChoice,
  type FilterCondition,
  type FilterDays,
  filterDaysStart,
  type FilterFlagField,
  filterPatterns,
  type WorkFilter,
} from "@/server/domain/work-filter";
import type {
  WorkItemKind,
  WorkItemSource,
  WorkItemStatus,
} from "@/server/domain/work-item";
import { searchTermsOf } from "@/server/domain/work-item-search";
import {
  githubIssues,
  products,
  repositories,
  runRecordings,
  runs,
  workItemImages,
  workItems,
  workItemSplitChildren,
} from "@/server/infrastructure/db/schema";
import { matchesTerm } from "@/server/infrastructure/db/sqlite-work-item-repository";

const REVIEW: WorkItemKind = "review";
const AUDIT: WorkItemSource = "audit";
const FAILED: RunResult = "failed";
const RECORDED = "recorded";

// 値がないことを表す文字。NULL は `IN` でも `NOT IN` でも当たらないので、比べる前にこれに替える。
const NOTHING = "";

// 実行の新しい順。タスクの実行を並べる順(`listByWorkItem`)と同じである。
const NEWEST_RUN = sql`${runs.startedAt} DESC, ${runs.attempt} DESC`;

const PRESENT: FilterCaution = "present";
const ABSENT: FilterCaution = "absent";

// 今の PR は、注意が必要な変更を含むか。一覧の行が使う決め方(`listCautioned`)と同じである。
// 印の種類は、読み戻すとき(`parseStoredChangeSummary`)と同じく、今の鍵だけを数える。
const CURRENT_CAUTION = sql`(
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM json_each(${runs.changeSummary}, '$.flags') AS flag
    WHERE json_extract(flag.value, '$.kind') IN (${sql.join(
      REVIEW_FLAG_KINDS.map((kind) => sql`${kind}`),
      sql`, `,
    )})
  ) THEN ${PRESENT} ELSE ${ABSENT} END
  FROM ${runs}
  WHERE ${runs.workItemId} = ${workItems.id}
    AND ${runs.changeSummary} IS NOT NULL
    AND ${runs.prNumber} = (
      SELECT ${runs.prNumber} FROM ${runs}
      WHERE ${runs.workItemId} = ${workItems.id}
      ORDER BY ${NEWEST_RUN} LIMIT 1
    )
  ORDER BY ${NEWEST_RUN} LIMIT 1
)`;

// 使ったリポジトリか、まだ実行がなければ、使うことになるリポジトリ(`effectiveRepository`)。
const REPOSITORY = sql`coalesce(
  (
    SELECT ${runs.repository} FROM ${runs}
    WHERE ${runs.workItemId} = ${workItems.id}
    ORDER BY ${NEWEST_RUN} LIMIT 1
  ),
  ${workItems.repository},
  (
    SELECT max(${repositories.fullName}) FROM ${repositories}
    WHERE ${repositories.productId} = ${products.id}
    HAVING count(*) = 1
  )
)`;

const COST = sql`(
  SELECT coalesce(sum(${runs.costUsd}), 0) FROM ${runs}
  WHERE ${runs.workItemId} = ${workItems.id}
)`;

const PAUSED: WorkItemStatus = "paused";
const IN_REVIEW: WorkItemStatus = "in_review";

// 画面に出す状態。人の判断を待つ一時停止は、確認待ちとして出す(`src/shared/shown-status.ts` の `shownStatusOf`)。
const SHOWN_STATUS = sql`CASE WHEN ${workItems.status} = ${PAUSED} AND (
  SELECT ${runs.pauseReason} FROM ${runs}
  WHERE ${runs.workItemId} = ${workItems.id}
  ORDER BY ${NEWEST_RUN} LIMIT 1
) IN (${sql.join(
  DECISION_PAUSE_REASONS.map((reason) => sql`${reason}`),
  sql`, `,
)}) THEN ${IN_REVIEW} ELSE ${workItems.status} END`;

// 値を選ぶ条件が比べるもの。
const CHOICE_VALUE = {
  kind: workItems.kind,
  product: products.id,
  status: SHOWN_STATUS,
  source: workItems.source,
  caution: CURRENT_CAUTION,
  documents: workItems.pattern,
  repository: REPOSITORY,
} as const satisfies Record<FilterChoice["field"], Column | SQL>;

const DAY_COLUMN = {
  finished: workItems.finishedAt,
  created: workItems.createdAt,
} as const satisfies Record<FilterDays["field"], Column>;

// はいのときの条件。`IN` の並びに NULL が混ざると、いいえの向きがどの行にも当たらなくなるので、NULL のありうる列では除く。
const FLAG: Readonly<Record<FilterFlagField, SQL | undefined>> = {
  routine: or(eq(workItems.kind, REVIEW), eq(workItems.source, AUDIT)),
  issue: sql`${workItems.id} IN (SELECT ${githubIssues.workItemId} FROM ${githubIssues} WHERE ${githubIssues.workItemId} IS NOT NULL)`,
  split: sql`${workItems.id} IN (SELECT ${workItemSplitChildren.parentId} FROM ${workItemSplitChildren})`,
  caused_bug: sql`${workItems.id} IN (SELECT ${workItems.causedByWorkItemId} FROM ${workItems} WHERE ${workItems.causedByWorkItemId} IS NOT NULL AND ${workItems.deletedAt} IS NULL)`,
  failed: sql`${workItems.id} IN (SELECT ${runs.workItemId} FROM ${runs} WHERE ${runs.result} = ${FAILED})`,
  image: sql`${workItems.id} IN (SELECT ${workItemImages.workItemId} FROM ${workItemImages})`,
  recording: sql`${workItems.id} IN (SELECT ${runs.workItemId} FROM ${runs} JOIN ${runRecordings} ON ${runRecordings.runId} = ${runs.id} WHERE ${runRecordings.outcome} = ${RECORDED})`,
};

function choiceValues(choice: FilterChoice): readonly string[] {
  switch (choice.field) {
    case "documents":
      return filterPatterns(choice.values).map((name) => name ?? NOTHING);
    case "caution":
      return choice.values.map((value) => (value === "none" ? NOTHING : value));
    default:
      return choice.values.map((value) => value ?? NOTHING);
  }
}

function matchesChoice(choice: FilterChoice): SQL {
  const value = sql`coalesce(${CHOICE_VALUE[choice.field]}, ${NOTHING})`;
  const values = [...choiceValues(choice)];
  return choice.not === true
    ? notInArray(value, values)
    : inArray(value, values);
}

function matchesDays(days: FilterDays, now: Date): SQL | undefined {
  const { within, since, until } = days;
  const column = DAY_COLUMN[days.field];
  // 日本時間の日付。条件の日付と同じ形にして、文字のまま比べる。
  const day = sql`strftime('%Y-%m-%d', ${column} / 1000 + ${JST_OFFSET_MS / 1000}, 'unixepoch')`;
  return and(
    within === undefined
      ? undefined
      : gte(column, new Date(filterDaysStart(within, now))),
    since === undefined ? undefined : gte(day, since),
    until === undefined ? undefined : lte(day, until),
  );
}

function matchesCondition(
  condition: FilterCondition,
  now: Date,
): SQL | undefined {
  if ("values" in condition) return matchesChoice(condition);
  if ("is" in condition) {
    const flag = sql`(${FLAG[condition.field]})`;
    return condition.is ? flag : not(flag);
  }
  switch (condition.field) {
    case "title":
      return and(...searchTermsOf(condition.text).map(matchesTerm));
    case "cost":
      return and(
        condition.min === undefined ? undefined : gte(COST, condition.min),
        condition.max === undefined ? undefined : lte(COST, condition.max),
      );
    case "finished":
    case "created":
      return matchesDays(condition, now);
  }
}

/**
 * 条件の並びを、SQL の条件にする。タスクの表(`workItems`)に、効いているプロダクト(`ALIVE_PRODUCT`)を結んだ問い合わせで使う。
 *
 * @param filter 絞る条件。
 * @param now 今の時刻。「N日以内」を決めるのに使う。
 * @returns すべての条件に当たるタスクを残す条件。条件がなければ undefined。
 */
export function matchesFilter(filter: WorkFilter, now: Date): SQL | undefined {
  return and(...filter.map((condition) => matchesCondition(condition, now)));
}
