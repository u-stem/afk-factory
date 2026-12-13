import { z } from "zod";

import type {
  AuthorStanding,
  IssueState,
  IssueSummary,
  PullRequestState,
  PullRequestSummary,
  Viewed,
} from "@/server/application/ports/github-reader";

// 一覧と、書いた人の立場を、GraphQL で読む。`gh pr list` と `gh issue list`、`gh pr view` と `gh issue view` の `--json` は、
// PR と Issue 自体の立場(`authorAssociation`)を返さないため(会話のコメントとレビューには、ある)。
// 立場は、一覧の1回の問い合わせに含める。1件ずつ問い合わせ直さない。
// 並びは、`gh pr list` と `gh issue list` と同じく、作られた新しい順にする。
// 外から来た値は、問い合わせの文に埋め込まず、変数に渡す。

// ユーザーのログイン名は、読み手の印として、どの問い合わせにも含める。書いた人が、ユーザーかを決めるため。
const VIEWER = "viewer { login }";

// 書いた人。ボットは `__typename` が `Bot` で、`login` に `app/` を付けて、`gh` の `--json` と同じ形にする。
const AUTHOR = "author { __typename login } authorAssociation";

/** PR の一覧の問い合わせ。 */
export const PULL_REQUEST_LIST_QUERY = `query($owner: String!, $name: String!, $first: Int!, $states: [PullRequestState!]) { ${VIEWER} repository(owner: $owner, name: $name) { pullRequests(first: $first, states: $states, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number title state isDraft ${AUTHOR} headRefName baseRefName labels(first: 100) { nodes { name } } createdAt updatedAt url } } } }`;

/** Issue の一覧の問い合わせ。PR は含まない。 */
export const ISSUE_LIST_QUERY = `query($owner: String!, $name: String!, $first: Int!, $states: [IssueState!]) { ${VIEWER} repository(owner: $owner, name: $name) { issues(first: $first, states: $states, orderBy: {field: CREATED_AT, direction: DESC}) { nodes { number title state ${AUTHOR} labels(first: 100) { nodes { name } } createdAt updatedAt url } } } }`;

/** PR を書いた人と立場の問い合わせ。 */
export const PULL_REQUEST_AUTHOR_QUERY = `query($owner: String!, $name: String!, $number: Int!) { ${VIEWER} repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${AUTHOR} } } }`;

/** Issue を書いた人と立場の問い合わせ。PR の番号では、Issue がないものとして答える。 */
export const ISSUE_AUTHOR_QUERY = `query($owner: String!, $name: String!, $number: Int!) { ${VIEWER} repository(owner: $owner, name: $name) { issue(number: $number) { ${AUTHOR} } } }`;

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

const PULL_REQUEST_STATES: Readonly<
  Record<"OPEN" | "CLOSED" | "MERGED", PullRequestState>
> = { OPEN: "open", CLOSED: "closed", MERGED: "merged" };

const ISSUE_STATES: Readonly<Record<"OPEN" | "CLOSED", IssueState>> = {
  OPEN: "open",
  CLOSED: "closed",
};

const viewerSchema = z.object({ login: z.string().min(1) });

// 書いた人。アカウントが消えていると null か、`login` が空になる。
const authorSchema = z
  .object({ __typename: z.string(), login: z.string() })
  .nullable()
  .transform((author) => {
    if (author === null || author.login === "") return null;
    return author.__typename === "Bot" ? `app/${author.login}` : author.login;
  });

// 立場は、GitHub の値のまま持つ。知らない値も、そのまま渡して、判断は domain に任せる。空文字は、読めなかったものとして断る。
const associationSchema = z.string().min(1);

const labelsSchema = z
  .object({ nodes: z.array(z.object({ name: z.string() })) })
  .transform((labels) => labels.nodes.map((label) => label.name));

const pullRequestNodeSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean(),
  author: authorSchema,
  authorAssociation: associationSchema,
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
  author: authorSchema,
  authorAssociation: associationSchema,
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

const standingSchema = z.object({
  author: authorSchema,
  authorAssociation: associationSchema,
});

// 番号の PR か Issue がなければ、それは null になる(`NOT_FOUND` の誤りが添う)。
const pullRequestStandingSchema = z.object({
  data: z.object({
    viewer: viewerSchema,
    repository: z.object({ pullRequest: standingSchema.nullable() }),
  }),
});

const issueStandingSchema = z.object({
  data: z.object({
    viewer: viewerSchema,
    repository: z.object({ issue: standingSchema.nullable() }),
  }),
});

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
      author: node.author,
      authorAssociation: node.authorAssociation,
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
      author: node.author,
      authorAssociation: node.authorAssociation,
      labels: node.labels,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
      url: node.url,
    })),
  };
}

/**
 * PR か Issue を書いた人と立場の答えを読む。
 *
 * 形が読めなければ undefined。番号のものがなければ null。
 *
 * @param kind 読むのが、PR か Issue か。
 * @param body `gh api graphql` の標準出力の JSON。
 */
export function parseStanding(
  kind: "pullRequest" | "issue",
  body: unknown,
): Viewed<AuthorStanding> | null | undefined {
  if (kind === "pullRequest") {
    const parsed = pullRequestStandingSchema.safeParse(body);
    if (!parsed.success) return undefined;
    const { viewer, repository } = parsed.data.data;
    return repository.pullRequest === null
      ? null
      : { viewerLogin: viewer.login, value: repository.pullRequest };
  }
  const parsed = issueStandingSchema.safeParse(body);
  if (!parsed.success) return undefined;
  const { viewer, repository } = parsed.data.data;
  return repository.issue === null
    ? null
    : { viewerLogin: viewer.login, value: repository.issue };
}
