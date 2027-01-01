import { z } from "zod";

import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type {
  GithubJobLog,
  GithubReviewPullRequests,
  LabeledPullRequests,
  PullRequestSnapshot,
} from "@/server/application/ports/github-review-pull-requests";
import type { CiJobStep } from "@/server/domain/ci-job-log";
import type { HeadChecks } from "@/server/domain/commit-checks";
import { isViewer } from "@/server/domain/issue-intake";
import type {
  GithubPullRequest,
  PullRequestState,
  UnreadablePullRequest,
} from "@/server/domain/pull-request-intake";
import { isFullName } from "@/server/domain/repository-name";
import {
  CHECK_CONTEXTS_FIELDS,
  CHECK_CONTEXTS_WITH_JOBS_FIELDS,
  checksReadOf,
  contextsSchema,
} from "@/server/infrastructure/gh/gh-check-contexts";
import { NODE_ID } from "@/server/infrastructure/gh/gh-comments";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  ACTOR,
  actorSchema,
  labeledEventSchema,
} from "@/server/infrastructure/gh/gh-issues";
import {
  isGraphqlRefusal,
  judgeGraphql,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import {
  judgeRest,
  judgeRestText,
} from "@/server/infrastructure/gh/gh-rest-outcome";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 端末の制御文字の列の始まりから、次の列の始まりか、行の終わりの前まで。列を閉じる `ESC \` は、中に含める。
// 行は、改行のほかに、`stripControlCharacters` が改行に直す文字でも終わる。domain は、直した後の行を読むため。
const SEQUENCE =
  // oxlint-disable-next-line no-control-regex -- 端末の制御文字の列を見分ける
  /[\u001b\u0090\u0098\u009b\u009d-\u009f][^\n\r\u001b\u0090\u0098\u009b\u009d-\u009f\u2028\u2029]*(?:\u001b\\[^\n\r\u001b\u0090\u0098\u009b\u009d-\u009f\u2028\u2029]*)*/g;

// 列の、始まりの文字だけ。
const SEQUENCE_START =
  // oxlint-disable-next-line no-control-regex -- 端末の制御文字の列を見分ける
  /^(?:\u001b[[\]PX^_]?|[\u0090\u0098\u009b\u009d-\u009f])/;

// 終わりの文字まで正しく続かない CSI。`Bun.stripANSI` は、間の日本語なども、次の英字まで除く。
// oxlint-disable-next-line no-control-regex -- 端末の制御文字の列を見分ける
const BROKEN_CSI = /^(?:\u001b\[|\u009b)(?![0-?]*[ -/]*[@-~])/;

// 閉じていない列は、始まりの文字だけを除き、後ろの文を残す。
// 題名などの余分な文字は残るが、ログに書かれた失敗の理由を、黙って消さないほうを選ぶ。
// `Bun.stripANSI` は、閉じていない列があると、末尾までを除く。後ろに足した改行も消えるかで、見分ける。
function stripSequence(sequence: string): string {
  const stripped = Bun.stripANSI(`${sequence}\n`);
  return BROKEN_CSI.test(sequence) || !stripped.endsWith("\n")
    ? sequence.replace(SEQUENCE_START, "")
    : stripped.slice(0, -1);
}

/**
 * ラベルを付けた PR を、リポジトリごとに1回の問い合わせで読む。ラベルの出来事も、同じ答えに含める。
 *
 * 確かめる材料と、足す行き先と、PR の先頭を、同じ時点の答えにするため。`gh pr list --label` と同じ `pullRequests(labels:)` の一覧であり、検索の索引は使わない。
 * 付けたラベルは、出来事の `LabeledEvent` で読む。古い順に並ぶ最後の100件を読む。ラベルを付けた出来事が、その中になければ、確かめられないものとして断る。
 * ラベルの出来事には、ラベルの `updatedAt` も読む。付けた後に、ラベルの名前などを変えたかを、domain が確かめる。
 * 並びは、更新が新しい順にする。ラベルを付けると更新日時が進むので、付けたばかりの PR が先に読める。
 * PR を書いた人と、フォークかは、読まない。レビューの方式は、着手の準備で、PR を読み直して決めるため(`readPullRequest`)。
 *
 * @public
 */
export const QUERY = `query($owner: String!, $name: String!, $label: String!, $after: String) { viewer { id } repository(owner: $owner, name: $name) { id nameWithOwner label(name: $label) { id } pullRequests(labels: [$label], states: OPEN, first: 30, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) { pageInfo { hasNextPage endCursor } nodes { id number url state headRefOid labels(first: 100) { nodes { name } } timelineItems(itemTypes: [LABELED_EVENT], last: 100) { nodes { __typename ... on LabeledEvent { createdAt label { name updatedAt } ${ACTOR} } } } } } } }`;

/**
 * PR の状態を、ID でまとめて読む問い合わせ。
 *
 * `nodes` は、引けなかったものを null で返す。状態は、`... on PullRequest` だけが持つ。
 * ID は、問い合わせの文に埋め込まず、変数に渡す。
 *
 * @public
 */
export const STATE_QUERY =
  "query($ids: [ID!]!) { nodes(ids: $ids) { __typename ... on PullRequest { id state } } }";

/**
 * PR 1つの今の姿を読む問い合わせ。
 *
 * 着手の準備と、コードを動かす前に読み直す。書いた人は、ユーザーだけが ID を持つ。
 * ラベルと、ラベルを付けた出来事は、コードを動かす前に、ログインしているユーザーが付けたラベルが今も付いているかを確かめるために読む。
 *
 * @public
 */
export const SNAPSHOT_QUERY = `query($id: ID!) { viewer { id login } node(id: $id) { __typename ... on PullRequest { id state isCrossRepository headRefOid baseRefName lastEditedAt editor { __typename ... on Node { id } } author { __typename ... on Node { id } } repository { id nameWithOwner } labels(first: 100) { nodes { name } } timelineItems(itemTypes: [LABELED_EVENT], last: 100) { nodes { __typename ... on LabeledEvent { createdAt label { name updatedAt } ${ACTOR} } } } titleEvents: timelineItems(itemTypes: [RENAMED_TITLE_EVENT], last: 1) { nodes { __typename ... on RenamedTitleEvent { ${ACTOR} } } } } } }`;

/**
 * PR の状態と、先頭のコミットのチェックを読む欄を作る。答えは `headChecksNodeSchema` で読む。
 *
 * @param contextsFields チェックを1つずつ読む欄(`CHECK_CONTEXTS_FIELDS` か `CHECK_CONTEXTS_WITH_JOBS_FIELDS`)。
 */
export function headChecksFields(contextsFields: string): string {
  return `id state commits(last: 1) { nodes { commit { oid statusCheckRollup { state ${contextsFields} } } } }`;
}

function headChecksQuery(contextsFields: string): string {
  return `query($id: ID!) { node(id: $id) { __typename ... on PullRequest { ${headChecksFields(contextsFields)} } } }`;
}

/**
 * PR の先頭のコミットのチェックを読む問い合わせ。
 *
 * チェックの集まり(`statusCheckRollup`)の状態と、チェックの名前と結果を、先頭の100件まで読む。
 * チェックの実行(`CheckRun`)と、コミットステータス(`StatusContext`)の両方を読む。
 * 失敗したジョブのログを引くために、GitHub Actions のジョブの ID と時刻も読む(`readJobLog`)。
 * チェックを読むコミットは、PR の最後のコミットである。
 * ID は、問い合わせの文に埋め込まず、変数に渡す。
 *
 * @public
 */
export const HEAD_CHECKS_QUERY = headChecksQuery(
  CHECK_CONTEXTS_WITH_JOBS_FIELDS,
);

/**
 * `HEAD_CHECKS_QUERY` から、ジョブを引くための欄を除いた問い合わせ。
 *
 * `HEAD_CHECKS_QUERY` が権限で断られたときに、読み直しに使う。足した欄だけを断られて、チェックの名前と結果まで失わないため。
 *
 * @public
 */
export const HEAD_CHECKS_WITHOUT_JOBS_QUERY = headChecksQuery(
  CHECK_CONTEXTS_FIELDS,
);

// 1回の問い合わせで引く ID の数。GitHub の `nodes` の上限(100)より小さく、余裕を持たせる。
const STATE_CHUNK = 50;

// ラベルの名前の形。`-f` で渡す値に、改行や制御文字を通さない。ファクトリーが作る名前は、これに収まる(`issueLabelName`)。
const LABEL_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/;

const stateSchema = z
  .enum(["OPEN", "CLOSED", "MERGED"])
  .transform((state): PullRequestState => {
    switch (state) {
      case "OPEN":
        return "open";
      case "CLOSED":
        return "closed";
      case "MERGED":
        return "merged";
    }
  });

const stateAnswerSchema = z.object({
  data: z.object({ nodes: z.array(z.unknown()) }),
});

// 1つのノード。PR で、知っている状態のものだけを読む。ほかは、`safeParse` が落として、答えに入れない。
const stateNodeSchema = z.object({
  __typename: z.literal("PullRequest"),
  id: z.string().regex(NODE_ID),
  state: stateSchema,
});

const headChecksAnswerSchema = z.object({
  data: z.object({ node: z.unknown() }),
});

/** PR の最後のコミットと、そのチェック。PR でないノードと、形の違うノードは、読めない(null)として扱う。 */
export const headChecksNodeSchema = z.object({
  __typename: z.literal("PullRequest"),
  id: z.string().regex(NODE_ID),
  state: stateSchema,
  commits: z.object({
    nodes: z.array(
      z.object({
        commit: z.object({
          oid: z.string().regex(/^[0-9a-f]{40,64}$/),
          statusCheckRollup: z
            .object({
              state: z.string(),
              contexts: contextsSchema,
            })
            .nullable(),
        }),
      }),
    ),
  }),
});

const stepTimeSchema = z.iso
  .datetime()
  .transform((time) => new Date(time))
  .nullable()
  .catch(null);

// ジョブのステップ。読めなくても、ログ全体から選べるので、失敗にせず、空にする。
const jobSchema = z
  .object({
    steps: z.array(
      z
        .object({
          name: z.string(),
          conclusion: z.string().nullable(),
          started_at: stepTimeSchema,
          completed_at: stepTimeSchema,
        })
        .transform((step): CiJobStep => ({
          name: step.name,
          conclusion: step.conclusion,
          startedAt: step.started_at,
          completedAt: step.completed_at,
        })),
    ),
  })
  .catch({ steps: [] });

// PR の見分けと場所。ここが読めない PR は、足さないだけでなく、断った記録も書けない。
const identitySchema = z.object({
  id: z.string().regex(NODE_ID),
  number: z.number().int().positive(),
  url: z.string(),
});

// PR の中身。ここが読めない PR は、確かめられないものとして断る。
const detailSchema = z.object({
  headRefOid: z.string().regex(/^[0-9a-f]{40,64}$/),
  state: stateSchema,
  labels: z.object({ nodes: z.array(z.object({ name: z.string() })) }),
  timelineItems: z.object({ nodes: z.array(labeledEventSchema) }),
});

const pageSchema = z.object({
  data: z.object({
    viewer: z.object({ id: z.string().min(1) }),
    repository: z
      .object({
        id: z.string().min(1),
        nameWithOwner: z.string().refine(isFullName),
        label: z.object({ id: z.string() }).nullable(),
        pullRequests: z.object({
          pageInfo: z.union([
            z.object({
              hasNextPage: z.literal(true),
              endCursor: z.string().min(1),
            }),
            z.object({ hasNextPage: z.literal(false) }),
          ]),
          // 1つずつ読む。形の違う PR が、ほかの PR を巻き込まないため。
          nodes: z.array(z.unknown()),
        }),
      })
      .nullable(),
  }),
});

type Page = z.infer<typeof pageSchema>;

const snapshotAnswerSchema = z.object({
  data: z.object({
    viewer: z.object({ id: z.string().min(1), login: z.string().min(1) }),
    node: z.unknown(),
  }),
});

// 1つの PR の今の姿。PR でないノードと、形の違うノードは、読めない(null)として扱う。
const snapshotNodeSchema = z.object({
  __typename: z.literal("PullRequest"),
  id: z.string().regex(NODE_ID),
  state: stateSchema,
  isCrossRepository: z.boolean(),
  headRefOid: z.string().regex(/^[0-9a-f]{40,64}$/),
  // 変更の要約と、先頭が動いた後のレビューの投稿(レビューした版との比較)のために読む。欠けていても、形が違っても、空でも、PR を読めないものにせず、null として読む。
  baseRefName: z
    .string()
    .nullish()
    .catch(null)
    .transform((name) => (name === undefined || name === "" ? null : name)),
  lastEditedAt: z.string().nullable(),
  editor: actorSchema,
  author: actorSchema,
  repository: z.object({
    id: z.string().min(1),
    nameWithOwner: z.string().min(1),
  }),
  labels: z.object({ nodes: z.array(z.object({ name: z.string() })) }),
  timelineItems: z.object({ nodes: z.array(labeledEventSchema) }),
  // タイトルを変えた、いちばん新しい出来事。変えた人だけを読む。
  titleEvents: z.object({
    nodes: z.array(
      z.object({
        __typename: z.literal("RenamedTitleEvent"),
        actor: actorSchema,
      }),
    ),
  }),
});

// PR 1つを、読めた PR か、読めなかった PR にする。見分けも読めなければ undefined。
// `fullName` は、GitHub が答えたリポジトリの正式な表記。URL の確かめに使う。大文字と小文字は区別しない。
function toPullRequest(
  node: unknown,
  fullName: string,
): GithubPullRequest | UnreadablePullRequest | undefined {
  const identity = identitySchema.safeParse(node);
  if (!identity.success) return undefined;
  const { url, number } = identity.data;
  const expected = `https://github.com/${fullName}/pull/${number}`;
  if (url.toLowerCase() !== expected.toLowerCase()) return undefined;
  const detail = detailSchema.safeParse(node);
  if (!detail.success) return { readable: false, ...identity.data };
  const { headRefOid, state, labels, timelineItems } = detail.data;
  return {
    readable: true,
    ...identity.data,
    state,
    headSha: headRefOid,
    labels: labels.nodes.map((label) => label.name),
    events: timelineItems.nodes,
  };
}

/**
 * `gh` で、レビューする GitHub の PR を読む `GithubReviewPullRequests` を作る。
 *
 * 認証は `gh` に任せる。読むだけで、GitHub には何も書かない。
 * 問い合わせの変数は、すべて `-f` で渡す。`-F` は `@` で始まる値をファイルとして読むので、外から来た値には使わない。
 * 問い合わせの文に、リポジトリとラベルの名前を埋め込まない。検索の文も作らない。
 * ジョブのログは REST で読む。リポジトリの名前とジョブの ID は、形を確かめてから、パスに入れる。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 失敗の種類は、GraphQL は `judgeGraphql`、ジョブのステップは `judgeRest`、ジョブのログ(平文)は `judgeRestText` が決める。
 * 答えの形が読めなければ `gh_unexpected` にする。ジョブのステップだけは、形が読めなくても失敗にせず、空にする。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `timeoutMs` は、gh を1回動かすのを諦めるミリ秒。
 *   `pageCap` は、読むページの数の上限。1ページは30件で、超えたら読み切らずに止める。
 *   `maxStdoutBytes` は、gh の標準出力の大きさの上限。超えたら、時間切れではなく、読めない答えとして扱う。
 *   `log` は、出力が上限を超えたときと、見分けられない PR を飛ばしたときに、英語の1行を渡す。題と本文は渡さない。
 *   どれも `main.ts` が既定を渡し、テストは偽の gh と小さな上限を渡す。
 *   `registry` があれば、動いている gh を登録する。止めるときにまとめて止められ、更新の前の確かめが、動いている数に数える。
 * @returns PR を読む ports。
 */
export function createGhReviewPullRequests(options: {
  readonly command: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs: number;
  readonly pageCap: number;
  readonly maxStdoutBytes: number;
  readonly log: (message: string) => void;
}): GithubReviewPullRequests {
  async function run(argv: readonly string[]) {
    const env = ghQueryEnv(process.env);
    const result = await runCommandResult([options.command, ...argv], {
      cwd: privateTemp(),
      env,
      timeoutMs: options.timeoutMs,
      registry: options.registry,
      maxStdoutBytes: options.maxStdoutBytes,
    });
    // 出力が大きすぎて止めたことは、時間切れと分けて残す。文は固定で、出力の中身は書かない。
    if (result === "too_large") {
      options.log(
        `Stopped gh: the output was larger than ${options.maxStdoutBytes} bytes`,
      );
    }
    return { result, envToken: usesEnvToken(env) };
  }

  async function readPage(
    owner: string,
    name: string,
    label: string,
    after: string | null,
  ): Promise<GithubAnswer<Page>> {
    const { result, envToken } = await run([
      "api",
      "graphql",
      "-f",
      `query=${QUERY}`,
      "-f",
      `owner=${owner}`,
      "-f",
      `name=${name}`,
      "-f",
      `label=${label}`,
      ...(after === null ? [] : ["-f", `after=${after}`]),
    ]);
    const answer = judgeGraphql(result, envToken);
    if (!answer.ok) return answer;
    const parsed = pageSchema.safeParse(answer.body);
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, failure: "gh_unexpected" };
  }

  return {
    async readLabeledPullRequests(fullName, label) {
      // 外から来た値は、gh に渡す前に確かめる。
      if (!isFullName(fullName) || !LABEL_NAME.test(label)) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const slash = fullName.indexOf("/");
      const owner = fullName.slice(0, slash);
      const name = fullName.slice(slash + 1);
      const pullRequests = new Map<
        string,
        GithubPullRequest | UnreadablePullRequest
      >();
      let skipped = 0;
      // 最初のページの、読み手とリポジトリの印。後のページが食い違えば、印がつながらない。
      let first:
        | {
            viewerId: string;
            id: string;
            fullName: string;
            labelExists: boolean;
          }
        | undefined;
      let after: string | null = null;
      for (let round = 1; ; round += 1) {
        const answer = await readPage(owner, name, label, after);
        if (!answer.ok) return answer;
        const { viewer, repository } = answer.value.data;
        // 読めないリポジトリ(見つからない、権限がない)は、PR がないのではなく、読めなかったことである。
        if (repository === null) return { ok: true, value: null };
        const seen = {
          viewerId: viewer.id,
          id: repository.id,
          fullName: repository.nameWithOwner,
          labelExists: repository.label !== null,
        };
        first ??= seen;
        if (
          first.viewerId !== seen.viewerId ||
          first.id !== seen.id ||
          first.labelExists !== seen.labelExists
        ) {
          return { ok: false, failure: "gh_unexpected" };
        }
        for (const node of repository.pullRequests.nodes) {
          const pullRequest = toPullRequest(node, repository.nameWithOwner);
          if (pullRequest === undefined) skipped += 1;
          else if (!pullRequests.has(pullRequest.id)) {
            pullRequests.set(pullRequest.id, pullRequest);
          }
        }
        const { pageInfo } = repository.pullRequests;
        if (!pageInfo.hasNextPage || round >= options.pageCap) {
          if (skipped > 0) {
            options.log(
              `Skipped ${skipped} pull request(s) of ${fullName}: their shape could not be read`,
            );
          }
          return {
            ok: true,
            value: {
              viewerId: first.viewerId,
              repository: { id: first.id, fullName: first.fullName },
              labelExists: first.labelExists,
              pullRequests: [...pullRequests.values()],
              // 上限に達しても次のページがあれば、読んだところまでを返して、読み切れなかったことを伝える。
              truncated: pageInfo.hasNextPage,
            } satisfies LabeledPullRequests,
          };
        }
        after = pageInfo.endCursor;
      }
    },

    async readPullRequestStates(ids) {
      const states = new Map<string, PullRequestState>();
      // 外から来た値は、gh に渡す前に確かめる。
      if (!ids.every((id) => NODE_ID.test(id))) {
        return { ok: false, failure: "gh_unexpected" };
      }
      for (let start = 0; start < ids.length; start += STATE_CHUNK) {
        const { result, envToken } = await run([
          "api",
          "graphql",
          "-f",
          `query=${STATE_QUERY}`,
          ...ids
            .slice(start, start + STATE_CHUNK)
            .flatMap((id) => ["-f", `ids[]=${id}`]),
        ]);
        // 消えた PR は `NOT_FOUND`、組織に断られた PR は `FORBIDDEN` の誤りと null で返る。どちらも答えとして読み、状態の分からないものとして飛ばす。
        // 読めない1件のために、ほかの PR の状態まで失わないため。
        const answer = judgeGraphql(result, envToken);
        if (!answer.ok) return answer;
        const parsed = stateAnswerSchema.safeParse(answer.body);
        if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
        for (const node of parsed.data.data.nodes) {
          const pullRequest = stateNodeSchema.safeParse(node);
          if (pullRequest.success) {
            states.set(pullRequest.data.id, pullRequest.data.state);
          }
        }
      }
      return { ok: true, value: states };
    },

    async readPullRequest(id) {
      if (!NODE_ID.test(id)) return { ok: false, failure: "gh_unexpected" };
      const { result, envToken } = await run([
        "api",
        "graphql",
        "-f",
        `query=${SNAPSHOT_QUERY}`,
        "-f",
        `id=${id}`,
      ]);
      // 消えた PR は、`NOT_FOUND` の誤りと null で返る。読めないものとして null で答える。
      // 組織に断られた(`FORBIDDEN`)ときは、null にせず失敗にする。1件だけを読むので、ほかの PR は巻き込まない。
      // null なら指摘の受け渡しなどをやめたと記録し、失敗なら後で読み直す呼ぶ側がある。断られただけの PR で、やめないため。
      const answer = judgeGraphql(result, envToken, new Set(["NOT_FOUND"]));
      if (!answer.ok) return answer;
      const parsed = snapshotAnswerSchema.safeParse(answer.body);
      if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
      const node = snapshotNodeSchema.safeParse(parsed.data.data.node);
      if (!node.success) return { ok: true, value: null };
      return {
        ok: true,
        value: {
          viewerId: parsed.data.data.viewer.id,
          viewerLogin: parsed.data.data.viewer.login,
          id: node.data.id,
          state: node.data.state,
          authorId:
            node.data.author?.kind === "user" ? node.data.author.id : null,
          isCrossRepository: node.data.isCrossRepository,
          headSha: node.data.headRefOid,
          baseRefName: node.data.baseRefName,
          repositoryId: node.data.repository.id,
          repositoryName: node.data.repository.nameWithOwner,
          // 編集した人が、ユーザーでないか、消えたときも、ログインしているユーザー以外として数える。
          bodyEditedByOther:
            node.data.lastEditedAt !== null &&
            !isViewer(node.data.editor, parsed.data.data.viewer.id),
          // 最後にタイトルを変えた人が、ログインしているユーザー以外か。変えた人が、ユーザーでないか、消えたときも、以外として数える。
          titleEditedByOther: node.data.titleEvents.nodes.some(
            (event) => !isViewer(event.actor, parsed.data.data.viewer.id),
          ),
          labels: node.data.labels.nodes.map((label) => label.name),
          events: node.data.timelineItems.nodes,
        } satisfies PullRequestSnapshot,
      };
    },

    async readHeadChecks(id) {
      if (!NODE_ID.test(id)) return { ok: false, failure: "gh_unexpected" };
      // 消えた PR は、`NOT_FOUND` の誤りと null で返る。読めないものとして null で答える。
      // 組織に断られた(`FORBIDDEN`)ときは、null にせず失敗にする。1件だけを読むので、ほかの PR は巻き込まない。
      // チェックの欄だけを断られると、その欄が null で返る。答えとして読むと、チェックが1つもないことと読み違えるため。
      const ask = async (query: string) => {
        const { result, envToken } = await run([
          "api",
          "graphql",
          "-f",
          `query=${query}`,
          "-f",
          `id=${id}`,
        ]);
        const answer = judgeGraphql(result, envToken, new Set(["NOT_FOUND"]));
        return {
          answer,
          refused: !answer.ok && isGraphqlRefusal(result, answer.failure),
        };
      };
      const first = await ask(HEAD_CHECKS_QUERY);
      // 断られたのが、ジョブを引くための欄だけなら、欄を除けば読める。1回だけ読み直す。
      const { answer } = first.refused
        ? await ask(HEAD_CHECKS_WITHOUT_JOBS_QUERY)
        : first;
      if (!answer.ok) return answer;
      const parsed = headChecksAnswerSchema.safeParse(answer.body);
      if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
      const node = headChecksNodeSchema.safeParse(parsed.data.data.node);
      const last = node.success ? node.data.commits.nodes[0] : undefined;
      if (!node.success || last === undefined) return { ok: true, value: null };
      const { commit } = last;
      return {
        ok: true,
        value: {
          state: node.data.state,
          headSha: commit.oid,
          ...checksReadOf(commit.statusCheckRollup, first.refused),
        } satisfies HeadChecks,
      };
    },

    async readJobLog(repository, jobId) {
      // 外から来た値は、gh に渡す前に確かめる。
      if (!isFullName(repository) || !Number.isSafeInteger(jobId)) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const path = `repos/${repository}/actions/jobs/${jobId}`;
      const job = await run(["api", "--method", "GET", path]);
      if (job.result === "too_large") {
        return { ok: false, failure: "gh_unexpected" };
      }
      const steps = judgeRest(job.result, job.envToken);
      if (steps.kind === "failed") return { ok: false, failure: steps.failure };
      if (steps.kind === "unreadable") return { ok: true, value: null };
      // `--allow-escape-sequences` を付けないと、gh は、端末の制御文字を含む答えを、本文を出さずに断る。CI のログは、ほとんどが色の指定を含む。
      // gh が断るのは、端末にそのまま出すと、端末を操作されるためである。ここでは端末に出さず、読んだ後に除くので、付けてよい。
      const log = await run([
        "api",
        "--allow-escape-sequences",
        "--method",
        "GET",
        `${path}/logs`,
      ]);
      if (log.result === "too_large") {
        return { ok: false, failure: "gh_unexpected" };
      }
      const answer = judgeRestText(log.result, log.envToken);
      if (answer.kind === "failed") {
        return { ok: false, failure: answer.failure };
      }
      // 期限が切れたログは 410、始まる前に終わったジョブのログは 404 で断られる。
      if (answer.kind === "unreadable") return { ok: true, value: null };
      return {
        ok: true,
        value: {
          steps: jobSchema.parse(steps.body).steps,
          text: answer.text.replace(SEQUENCE, stripSequence),
        } satisfies GithubJobLog,
      };
    },
  };
}
