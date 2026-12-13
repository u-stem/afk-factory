import { z } from "zod";

import type {
  IssueState,
  IssueSummary,
  ItemStanding,
  PullRequestStanding,
  PullRequestState,
  PullRequestSummary,
  Viewed,
} from "@/server/application/ports/github-reader";

// 一覧と、書いた人の事実を、GraphQL で読む。`gh pr list` と `gh issue list`、`gh pr view` と `gh issue view` の `--json` は、
// PR と Issue 自体の立場(`authorAssociation`)を返さないため(会話のコメントとレビューには、ある)。
// 書いた人の事実は、一覧の1回の問い合わせに含める。1件ずつ問い合わせ直さない。
// 並びは、`gh pr list` と `gh issue list` と同じく、作られた新しい順にする。
// 外から来た値は、問い合わせの文に埋め込まず、変数に渡す。

/** 1回の問い合わせで読める件数の上限。GraphQL の `first` の上限である。 */
export const LIST_LIMIT_MAX = 100;

// ユーザーのログイン名は、読み手の印として、どの問い合わせにも含める。書いた人が、ユーザーかを決めるため。
const VIEWER = "viewer { login }";

// 書いた人と、本文を最後に編集した人と、タイトルを最後に変えた人。
// `viewerDidAuthor` は、ユーザーが書いたかを、GitHub が答える。ログイン名の比べ合いで決めない。
// アカウントの種類(`__typename`)は、`User`、`Bot` などである。
// タイトルの変更は、`editor` と `lastEditedAt` に現れない。変更の出来事(`RENAMED_TITLE_EVENT`)を、別に読む。
// 出来事は、行ごとに最後の1件だけを読む。一覧の1回の問い合わせに収まる(100行で確かめた)。
const ORIGIN =
  "author { __typename login } authorAssociation viewerDidAuthor lastEditedAt editor { __typename login } titleEvents: timelineItems(itemTypes: [RENAMED_TITLE_EVENT], last: 1) { nodes { __typename ... on RenamedTitleEvent { actor { __typename login } } } }";

// PR のブランチがあるリポジトリ。フォークかと、その持ち主を読む。
const HEAD = "isCrossRepository headRepositoryOwner { login }";

/** PR の一覧の問い合わせ。 */
export const PULL_REQUEST_LIST_QUERY = `query($owner: String!, $name: String!, $first: Int!, $states: [PullRequestState!]) { ${VIEWER} repository(owner: $owner, name: $name) { pullRequests(first: $first, states: $states, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number title state isDraft ${ORIGIN} ${HEAD} headRefName baseRefName labels(first: 100) { nodes { name } } createdAt updatedAt url } } } }`;

/** Issue の一覧の問い合わせ。PR は含まない。 */
export const ISSUE_LIST_QUERY = `query($owner: String!, $name: String!, $first: Int!, $states: [IssueState!]) { ${VIEWER} repository(owner: $owner, name: $name) { issues(first: $first, states: $states, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number title state ${ORIGIN} labels(first: 100) { nodes { name } } createdAt updatedAt url } } } }`;

/** PR を書いた人とブランチの問い合わせ。 */
export const PULL_REQUEST_AUTHOR_QUERY = `query($owner: String!, $name: String!, $number: Int!) { ${VIEWER} repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${ORIGIN} ${HEAD} } } }`;

/** Issue を書いた人の問い合わせ。PR の番号では、Issue がないものとして答える。 */
export const ISSUE_AUTHOR_QUERY = `query($owner: String!, $name: String!, $number: Int!) { ${VIEWER} repository(owner: $owner, name: $name) { issue(number: $number) { ${ORIGIN} } } }`;

/** `PullRequestState` の絞り込みを、GraphQL の `states` にする。 */
export const PULL_REQUEST_STATES_OF = {
  open: ["OPEN"],
  closed: ["CLOSED"],
  merged: ["MERGED"],
  all: ["OPEN", "CLOSED", "MERGED"],
} as const;

/** `IssueState` の絞り込みを、GraphQL の `states` にする。 */
export const ISSUE_STATES_OF = {
  open: ["OPEN"],
  closed: ["CLOSED"],
  all: ["OPEN", "CLOSED"],
} as const;

/** GitHub の PR の状態を、`PullRequestState` にする。 */
export const PULL_REQUEST_STATES: Readonly<
  Record<"OPEN" | "CLOSED" | "MERGED", PullRequestState>
> = { OPEN: "open", CLOSED: "closed", MERGED: "merged" };

/** GitHub の Issue の状態を、`IssueState` にする。 */
export const ISSUE_STATES: Readonly<Record<"OPEN" | "CLOSED", IssueState>> = {
  OPEN: "open",
  CLOSED: "closed",
};

const viewerSchema = z.object({ login: z.string().min(1) });

// アカウント。消えたアカウントは、null か、`login` が空になる。
const actorSchema = z
  .object({ __typename: z.string().min(1), login: z.string() })
  .nullable();

// 書いた人。ボットは `__typename` が `Bot` で、`login` に `app/` を付けて、`gh` の `--json` と同じ形にする。
const authorSchema = actorSchema.transform((author) => {
  if (author === null || author.login === "") {
    return { login: null, type: null };
  }
  return {
    login: author.__typename === "Bot" ? `app/${author.login}` : author.login,
    type: author.__typename,
  };
});

// 本文を最後に編集した人か、タイトルを最後に変えた人。いなければ null。種類だけを持つ。
const editorSchema = actorSchema.transform((editor) =>
  editor === null ? null : editor.__typename,
);

// 立場は、GitHub の値のまま持つ。知らない値も、そのまま渡して、判断は domain に任せる。空文字は、読めなかったものとして断る。
const associationSchema = z.string().min(1);

// ブランチのあるリポジトリの持ち主。リポジトリが消えると null になる。
const headOwnerSchema = z
  .object({ login: z.string().min(1) })
  .nullable()
  .transform((owner) => (owner === null ? null : owner.login));

const labelsSchema = z
  .object({ nodes: z.array(z.object({ name: z.string() })) })
  .transform((labels) => labels.nodes.map((label) => label.name));

// 書いた人の事実。どれも、読めなければ、問い合わせの答えの形が違うことにして断る。
const originShape = {
  author: authorSchema,
  authorAssociation: associationSchema,
  viewerDidAuthor: z.boolean(),
  lastEditedAt: z.string().nullable(),
  editor: editorSchema,
  // タイトルを変えた出来事。最後の1件だけ。種類だけを持つ。変えた人が消えていれば null。
  titleEvents: z.object({
    nodes: z.array(
      z.object({
        __typename: z.literal("RenamedTitleEvent"),
        actor: editorSchema,
      }),
    ),
  }),
};

const headShape = {
  isCrossRepository: z.boolean(),
  headRepositoryOwner: headOwnerSchema,
};

const pullRequestNodeSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean(),
  ...originShape,
  ...headShape,
  headRefName: z.string(),
  baseRefName: z.string(),
  labels: labelsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  url: z.string(),
});

const issueNodeSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  state: z.enum(["OPEN", "CLOSED"]),
  ...originShape,
  labels: labelsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  url: z.string(),
});

// リポジトリが読めないと、`repository` が null になる。読めなかった答えとして、形の違いと同じに断る。
const pullRequestListSchema = z.object({
  data: z.object({
    viewer: viewerSchema,
    repository: z.object({
      pullRequests: z.object({ nodes: z.array(pullRequestNodeSchema) }),
    }),
  }),
});

const issueListSchema = z.object({
  data: z.object({
    viewer: viewerSchema,
    repository: z.object({
      issues: z.object({ nodes: z.array(issueNodeSchema) }),
    }),
  }),
});

// 番号の PR か Issue がなければ、それは null になる(`NOT_FOUND` の誤りが添う)。
const pullRequestStandingSchema = z.object({
  data: z.object({
    viewer: viewerSchema,
    repository: z.object({
      pullRequest: z.object({ ...originShape, ...headShape }).nullable(),
    }),
  }),
});

const issueStandingSchema = z.object({
  data: z.object({
    viewer: viewerSchema,
    repository: z.object({ issue: z.object(originShape).nullable() }),
  }),
});

// 書いた人の事実を、ports の形にする。
function itemStandingOf(node: z.infer<z.ZodObject<typeof originShape>>) {
  return {
    author: node.author.login,
    authorAssociation: node.authorAssociation,
    authorType: node.author.type,
    viewerDidAuthor: node.viewerDidAuthor,
    bodyEdited: node.lastEditedAt !== null,
    editorType: node.editor,
    titleRenamed: node.titleEvents.nodes.length > 0,
    titleRenamerType: node.titleEvents.nodes.at(-1)?.actor ?? null,
  } satisfies ItemStanding;
}

function pullRequestStandingOf(
  node: z.infer<z.ZodObject<typeof originShape & typeof headShape>>,
) {
  return {
    ...itemStandingOf(node),
    isCrossRepository: node.isCrossRepository,
    headOwner: node.headRepositoryOwner,
  } satisfies PullRequestStanding;
}

/**
 * PR の一覧の答えを読む。形が読めなければ undefined。
 *
 * @param body `gh api graphql` の標準出力の JSON。
 */
export function parsePullRequestList(
  body: unknown,
): Viewed<readonly PullRequestSummary[]> | undefined {
  const parsed = pullRequestListSchema.safeParse(body);
  if (!parsed.success) return undefined;
  const { viewer, repository } = parsed.data.data;
  return {
    viewerLogin: viewer.login,
    value: repository.pullRequests.nodes.map((node) => ({
      number: node.number,
      title: node.title,
      state: PULL_REQUEST_STATES[node.state],
      draft: node.isDraft,
      ...pullRequestStandingOf(node),
      head: node.headRefName,
      base: node.baseRefName,
      labels: node.labels,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
      url: node.url,
    })),
  };
}

/**
 * Issue の一覧の答えを読む。形が読めなければ undefined。
 *
 * @param body `gh api graphql` の標準出力の JSON。
 */
export function parseIssueList(
  body: unknown,
): Viewed<readonly IssueSummary[]> | undefined {
  const parsed = issueListSchema.safeParse(body);
  if (!parsed.success) return undefined;
  const { viewer, repository } = parsed.data.data;
  return {
    viewerLogin: viewer.login,
    value: repository.issues.nodes.map((node) => ({
      number: node.number,
      title: node.title,
      state: ISSUE_STATES[node.state],
      ...itemStandingOf(node),
      labels: node.labels,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
      url: node.url,
    })),
  };
}

/**
 * PR を書いた人とブランチの答えを読む。
 *
 * 形が読めなければ undefined。番号の PR がなければ null。
 *
 * @param body `gh api graphql` の標準出力の JSON。
 */
export function parsePullRequestStanding(
  body: unknown,
): Viewed<PullRequestStanding> | null | undefined {
  const parsed = pullRequestStandingSchema.safeParse(body);
  if (!parsed.success) return undefined;
  const { viewer, repository } = parsed.data.data;
  return repository.pullRequest === null
    ? null
    : {
        viewerLogin: viewer.login,
        value: pullRequestStandingOf(repository.pullRequest),
      };
}

/**
 * Issue を書いた人の答えを読む。
 *
 * 形が読めなければ undefined。番号の Issue がなければ null。
 *
 * @param body `gh api graphql` の標準出力の JSON。
 */
export function parseIssueStanding(
  body: unknown,
): Viewed<ItemStanding> | null | undefined {
  const parsed = issueStandingSchema.safeParse(body);
  if (!parsed.success) return undefined;
  const { viewer, repository } = parsed.data.data;
  return repository.issue === null
    ? null
    : {
        viewerLogin: viewer.login,
        value: itemStandingOf(repository.issue),
      };
}
