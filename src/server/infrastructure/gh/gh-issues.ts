import { tmpdir } from "node:os";

import { z } from "zod";

import type {
  GithubIssues,
  IssueChangeFacts,
  IssueState,
  LabelAnswer,
  LabeledIssues,
} from "@/server/application/ports/github-issues";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { GithubActor } from "@/server/domain/github-comment";
import {
  isFactoryComment,
  ISSUE_COMMENT_READ_LIMIT,
} from "@/server/domain/issue-change";
import type {
  GithubIssue,
  IssueEdit,
  IssueEvent,
  LabeledEvent,
  UnreadableIssue,
} from "@/server/domain/issue-intake";
import { isFullName } from "@/server/domain/repository-name";
import { NODE_ID } from "@/server/infrastructure/gh/gh-comments";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  EXIT_AUTH_REQUIRED,
  EXIT_FAILED,
  EXIT_OK,
  HTTP_UNAUTHORIZED,
  judgeGraphql,
  NETWORK_TEXT,
  RATE_LIMIT_TEXT,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import {
  createCommentWriter,
  createIssueCloser,
} from "@/server/infrastructure/gh/gh-replies";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// ラベルを付けた Issue を、リポジトリごとに1回の問い合わせで読む。ラベルの出来事と編集の記録も、同じ答えに含める。
// 確かめる文と、足す文を、同じ時点の答えにするため。`gh issue list --label` と同じ `issues(labels:)` の一覧であり、検索の索引は使わない。
// 付けたラベルは、出来事の `LabeledEvent` で、タイトルの変更は `RenamedTitleEvent` で読む。本文の編集は `userContentEdits` で読む。
// 出来事は、古い順に並ぶ最後の100件を読む。ラベルを付けた出来事が、その中になければ、確かめられないものとして断る。
// それより前の出来事があるか(`hasPreviousPage`)も読む。タイトルの変更が、100件の外へ押し出されていないかを、domain が確かめる。
// ラベルの出来事には、ラベルの `updatedAt` も読む。付けた後に、ラベルの名前などを変えたかを、domain が確かめる。
// 編集の記録は、新しい順の先頭の100件を読む。総数が100件を超えるときは、ラベルの直前まで届いているかを、domain が確かめる。
// Issue 自身の `lastEditedAt` と `editor` も読む。編集の記録から漏れた編集を、見落とさないための、2つ目の確かめである。
// 並びは、更新が新しい順にする。ラベルを付けると更新日時が進むので、付けたばかりの Issue が先に読める。
// 作成順にすると、開いている Issue が1回の上限を超えて続いたときに、新しく付けた Issue が、後ろに押し出されて読めない。
// 本文は、書かれた文(`body`)と、描いた HTML(`bodyHTML`)を、同じ答えで読む。ほかの人が書いた本文は、描いた側を使う。
// 書いた人(`author`)も読み、どちらを使うかを domain が決める。
// 行為者は、`__typename` と ID だけを読む。ユーザーだけが、ログインしているユーザーと同じ ID になりうる。
export const ACTOR = "actor { __typename ... on Node { id } }";
// 1回に読む Issue の数と、描いた本文を読むかの組。前から順に試す。
type PageShape = { readonly size: number; readonly rendered: boolean };

// ふだんの形。`pageCap` が数える1ページである。
const FULL_PAGE: PageShape = { size: 30, rendered: true };

// 答えが出力の上限を超えたときの形。描いた本文は、参照や宛先が多いと、書かれた本文の数十倍になる。
// 件数を減らし、1件でも超えるときは、描いた本文を読まない。読まなかった Issue は、ほかの人の本文なら、確かめられないものとして断る。
const PAGE_SHAPES: readonly [PageShape, ...PageShape[]] = [
  FULL_PAGE,
  { size: 10, rendered: true },
  { size: 3, rendered: true },
  { size: 1, rendered: true },
  { size: 1, rendered: false },
];

function issuesQuery({ size, rendered }: PageShape): string {
  return `query($owner: String!, $name: String!, $label: String!, $after: String) { viewer { id } repository(owner: $owner, name: $name) { id nameWithOwner label(name: $label) { id } issues(labels: [$label], states: OPEN, first: ${size}, after: $after, orderBy: {field: UPDATED_AT, direction: DESC}) { pageInfo { hasNextPage endCursor } nodes { id number url title body ${rendered ? "bodyHTML " : ""}author { __typename ... on Node { id } } lastEditedAt editor { __typename ... on Node { id } } labels(first: 100) { nodes { name } } timelineItems(itemTypes: [LABELED_EVENT, RENAMED_TITLE_EVENT], last: 100) { pageInfo { hasPreviousPage } nodes { __typename ... on LabeledEvent { createdAt label { name updatedAt } ${ACTOR} } ... on RenamedTitleEvent { createdAt ${ACTOR} } } } userContentEdits(first: 100) { totalCount nodes { createdAt editedAt editor { __typename ... on Node { id } } } } } } } }`;
}

/**
 * ラベルを付けた Issue の一覧の問い合わせ。
 *
 * @public
 */
export const QUERY = issuesQuery(FULL_PAGE);

/**
 * Issue の状態を、ID でまとめて読む問い合わせ。
 *
 * `nodes` は、引けなかったものを null で返す。状態は、`... on Issue` だけが持つ。
 * ID は、問い合わせの文に埋め込まず、変数に渡す。
 *
 * @public
 */
export const STATE_QUERY =
  "query($ids: [ID!]!) { nodes(ids: $ids) { __typename ... on Issue { id state } } }";

// 1回の問い合わせで引く ID の数。GitHub の `nodes` の上限(100)より小さく、余裕を持たせる。
const STATE_CHUNK = 50;

const stateAnswerSchema = z.object({
  data: z.object({ nodes: z.array(z.unknown()) }),
});

// 1つのノード。Issue で、知っている状態のものだけを読む。ほかは、`safeParse` が落として、答えに入れない。
const stateNodeSchema = z.object({
  __typename: z.literal("Issue"),
  id: z.string().regex(NODE_ID),
  state: z.enum(["OPEN", "CLOSED"]),
});

/**
 * 本文の編集とコメントの追加を、ID でまとめて読む問い合わせ(1回目)。
 *
 * 時刻と、コメントを書いた人の ID だけを頼む。本文とコメントの文は、頼まない。
 * 本文の編集は、最新の編集の記録(`userContentEdits`)と、Issue 自身の `lastEditedAt` の遅いほうで決める。
 * 編集した人は問わないので、頼まない。コメントは、新しい `ISSUE_COMMENT_READ_LIMIT` 件を読む。
 * `viewer` は、ログインしているユーザーの ID。コメントを書いた人と比べる。
 * 状態の問い合わせ(`STATE_QUERY`)とは、別の文にする。
 *
 * @public
 */
export const CHANGE_QUERY = `query($ids: [ID!]!) { viewer { id } nodes(ids: $ids) { __typename ... on Issue { id lastEditedAt userContentEdits(first: 1) { nodes { createdAt editedAt } } comments(last: ${ISSUE_COMMENT_READ_LIMIT}) { nodes { id createdAt author { __typename ... on Node { id } } } } } } }`;

/**
 * ログインしているユーザーが書いたコメントだけの、本文を読む問い合わせ(2回目)。
 *
 * ファクトリーのコメントかを分けるためである。
 * ほかの人のコメントの本文は、頼まない。読んだ本文は、分けた後に捨てる。
 *
 * @public
 */
export const COMMENT_BODY_QUERY =
  "query($ids: [ID!]!) { nodes(ids: $ids) { __typename ... on IssueComment { id body } } }";

// 変化の問い合わせで、1回に引く Issue の数。1つの Issue が100件のコメントを返すので、状態の問い合わせより小さくする。
const CHANGE_CHUNK = 20;

// コメントの本文を引く ID の数。GitHub の `nodes` の上限(100)より小さく、余裕を持たせる。
const BODY_CHUNK = 50;

// ラベルの色と説明。ファクトリーが決める固定の値で、GitHub の説明の上限(100文字)に収める。
const LABEL_COLOR = "0075CA";
const LABEL_DESCRIPTION =
  "ファクトリーがこのラベルを付けた Issue を作業項目として足します";

// ラベルの名前の形。`-f` で渡す値に、改行や制御文字を通さない。ファクトリーが作る名前は、これに収まる(`issueLabelName`)。
const LABEL_NAME = /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/;

// ラベルがすでにあることを表す、gh の標準エラーの文。GitHub の `already_exists` と、gh が添える文のどちらにも当てる。
const ALREADY_EXISTS = /already[ _]exists/i;

// GitHub が HTTP の 4xx で断った文。401 と回数の上限は、先に見分けて除く。
const HTTP_CLIENT_ERROR = /\bHTTP 4\d\d\b/;

const timeSchema = z.iso.datetime().transform((value) => new Date(value));

// 行為者。null は、GitHub が返さなかったこと(消えたユーザーなど)。ユーザー以外(Bot、アプリ、組織)は `other` にする。
export const actorSchema = z
  .object({ __typename: z.string(), id: z.string().optional() })
  .nullable()
  .transform((raw): GithubActor | null => {
    if (raw === null) return null;
    return raw.__typename === "User" && raw.id !== undefined
      ? { kind: "user", id: raw.id }
      : { kind: "other" };
  });

// ラベルを付けた出来事。PR の読み出し(`gh-review-pull-requests.ts`)も、同じ形で読む。
export const labeledEventSchema = z
  .object({
    __typename: z.literal("LabeledEvent"),
    createdAt: timeSchema,
    // 消したラベルの出来事は、ラベルが null で返る。どのラベルとも違う名前にし、変えた時刻は出来事の時刻にする。
    // ラベルの `updatedAt` が null のときも、出来事の時刻にする。Issue ごと読めないものにはしない。
    label: z
      .object({ name: z.string(), updatedAt: timeSchema.nullable() })
      .nullable(),
    actor: actorSchema,
  })
  .transform((event): LabeledEvent => ({
    kind: "labeled",
    label: event.label?.name ?? "",
    at: event.createdAt,
    actor: event.actor,
    labelUpdatedAt: event.label?.updatedAt ?? event.createdAt,
  }));

const eventSchema = z.discriminatedUnion("__typename", [
  labeledEventSchema,
  z
    .object({
      __typename: z.literal("RenamedTitleEvent"),
      createdAt: timeSchema,
      actor: actorSchema,
    })
    .transform((event): IssueEvent => ({
      kind: "retitled",
      at: event.createdAt,
      actor: event.actor,
    })),
]);

// 編集の時刻は、記録した時刻と編集した時刻の、遅いほうにする。確かめでは、後から編集されたことを、見落とさない側に倒す。
const editSchema = z
  .object({
    createdAt: timeSchema,
    editedAt: timeSchema.nullable(),
    editor: actorSchema,
  })
  .transform((edit): IssueEdit => ({
    at:
      edit.editedAt !== null && edit.editedAt > edit.createdAt
        ? edit.editedAt
        : edit.createdAt,
    editor: edit.editor,
  }));

// Issue の見分けと場所。ここが読めない Issue は、足さないだけでなく、断った記録も書けない。
// URL は、作業項目に結び、画面のリンクにする。そのため、答えたリポジトリの、その番号の Issue の URL だけを通す。
const identitySchema = z.object({
  id: z.string().regex(NODE_ID),
  number: z.number().int().positive(),
  url: z.string(),
});

// Issue の中身。ここが読めない Issue は、確かめられないものとして断る。
const detailSchema = z.object({
  title: z.string(),
  body: z.string(),
  // 答えが大きすぎて、描いた本文を頼まなかったときは、ない。
  bodyHTML: z.string().optional(),
  author: actorSchema,
  // 編集のないときは、どちらも null で返る。
  lastEditedAt: timeSchema.nullable(),
  editor: actorSchema,
  labels: z.object({ nodes: z.array(z.object({ name: z.string() })) }),
  timelineItems: z.object({
    pageInfo: z.object({ hasPreviousPage: z.boolean() }),
    nodes: z.array(eventSchema),
  }),
  userContentEdits: z.object({
    totalCount: z.number().int().min(0),
    nodes: z.array(editSchema),
  }),
});

const pageSchema = z.object({
  data: z.object({
    viewer: z.object({ id: z.string().min(1) }),
    repository: z
      .object({
        id: z.string().min(1),
        nameWithOwner: z.string().refine(isFullName),
        label: z.object({ id: z.string() }).nullable(),
        issues: z.object({
          pageInfo: z.union([
            z.object({
              hasNextPage: z.literal(true),
              endCursor: z.string().min(1),
            }),
            z.object({ hasNextPage: z.literal(false) }),
          ]),
          // 1つずつ読む。形の違う Issue が、ほかの Issue を巻き込まないため。
          nodes: z.array(z.unknown()),
        }),
      })
      .nullable(),
  }),
});

type Page = z.infer<typeof pageSchema>;

const changeAnswerSchema = z.object({
  data: z.object({
    viewer: z.object({ id: z.string().min(1) }),
    nodes: z.array(z.unknown()),
  }),
});

// 変化を読む Issue 1つ。コメントの本文は、まだ持たない。書いた人が消えたユーザー(null)のコメントは、ユーザー以外のものとして扱う。
const changeNodeSchema = z.object({
  __typename: z.literal("Issue"),
  id: z.string().regex(NODE_ID),
  lastEditedAt: timeSchema.nullable(),
  userContentEdits: z.object({
    nodes: z.array(
      z.object({ createdAt: timeSchema, editedAt: timeSchema.nullable() }),
    ),
  }),
  comments: z.object({
    nodes: z.array(
      z.object({
        id: z.string().regex(NODE_ID),
        createdAt: timeSchema,
        author: actorSchema.transform(
          (actor): GithubActor => actor ?? { kind: "other" },
        ),
      }),
    ),
  }),
});

const bodyAnswerSchema = z.object({
  data: z.object({ nodes: z.array(z.unknown()) }),
});

const bodyNodeSchema = z.object({
  __typename: z.literal("IssueComment"),
  id: z.string().regex(NODE_ID),
  body: z.string(),
});

const refusalSchema = z.object({
  errors: z
    .array(
      z.object({
        type: z.string().optional(),
        // 読めない場所は、場所がないものとして扱う。形の違う1件のために、ほかの断りまで見落とさないため。
        path: z.array(z.unknown()).optional().catch(undefined),
      }),
    )
    .optional(),
});

// `nodes` の何番目が断られた(`FORBIDDEN`)かを、誤りの場所(`["nodes", 0, ...]`)から見分ける関数を作る。
// 断られたノードは、消えたノードと同じ null で返る。場所のない誤りは、どれが断られたか分からないので、すべてに当てる。
function refusalsOf(body: unknown): (index: number) => boolean {
  const refusals = (refusalSchema.safeParse(body).data?.errors ?? []).filter(
    (error) => error.type === "FORBIDDEN",
  );
  return (index) =>
    refusals.some(({ path }) => path === undefined || path[1] === index);
}

// 種別が Issue のノードか。形が読めなかったノードを、消えた Issue(null)や Issue でないものと分けて数えるために使う。
function isIssueNode(node: unknown): boolean {
  return z.object({ __typename: z.literal("Issue") }).safeParse(node).success;
}

// 本文を最後に編集した時刻。編集の記録の最新と、Issue 自身の最後の編集の、遅いほう。編集がなければ null。
// 編集の記録は、記録した時刻と編集した時刻の、遅いほうを使う(`editSchema` と同じ)。
function latestBodyEdit(node: z.infer<typeof changeNodeSchema>): Date | null {
  const times = [
    node.lastEditedAt,
    ...node.userContentEdits.nodes.flatMap((edit) => [
      edit.createdAt,
      edit.editedAt,
    ]),
  ].filter((time): time is Date => time !== null);
  return times.reduce<Date | null>(
    (latest, time) => (latest === null || time > latest ? time : latest),
    null,
  );
}

// Issue 1つを、読めた Issue か、読めなかった Issue にする。見分けも読めなければ undefined。
// `fullName` は、GitHub が答えたリポジトリの正式な表記。URL の確かめに使う。大文字と小文字は区別しない。
function toIssue(
  node: unknown,
  fullName: string,
): GithubIssue | UnreadableIssue | undefined {
  const identity = identitySchema.safeParse(node);
  if (!identity.success) return undefined;
  const { url, number } = identity.data;
  const expected = `https://github.com/${fullName}/issues/${number}`;
  if (url.toLowerCase() !== expected.toLowerCase()) return undefined;
  const detail = detailSchema.safeParse(node);
  if (!detail.success) return { readable: false, ...identity.data };
  const { title, body, author, lastEditedAt, editor, labels, timelineItems } =
    detail.data;
  return {
    readable: true,
    ...identity.data,
    title,
    body,
    bodyHtml: detail.data.bodyHTML ?? null,
    author,
    labels: labels.nodes.map((label) => label.name),
    events: timelineItems.nodes,
    eventsTruncated: timelineItems.pageInfo.hasPreviousPage,
    edits: detail.data.userContentEdits.nodes,
    editsTotal: detail.data.userContentEdits.totalCount,
    lastEdit: lastEditedAt === null ? null : { at: lastEditedAt, editor },
  };
}

/**
 * `gh` で GitHub の Issue を読み、ラベルを作り、コメントを書く `GithubIssues` を作る。
 *
 * 認証は `gh` に任せる。書くのは、ラベルを作る呼び出しと、コメントを書く呼び出しだけである。
 * Issue の状態は、ID を `-f ids[]=<ID>` の変数で渡して読む(`STATE_QUERY`)。ID は、ノードの ID の形だけを通す。
 * コメントは、`gh api graphql` の `addComment` に、Issue のノードの ID を渡して書く(`createCommentWriter`)。
 * 本文は、標準入力の JSON で渡す。引数にもファイルにもならない。
 * 読む問い合わせの変数は、すべて `-f` で渡す。`-F` は `@` で始まる値をファイルとして読むので、外から来た値には使わない。
 * 問い合わせの文に、リポジトリとラベルの名前を埋め込まない。検索の文も作らない。
 * ラベルを作るときは、名前の前に `--` を置き、名前がオプションと読まれないようにする。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 失敗の種類は `judgeGraphql` が決める。答えの形が読めなければ `gh_unexpected` にする。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `timeoutMs` は、gh を1回動かすのを諦めるミリ秒。
 *   `pageCap` は、読むページの数の上限。1ページは30件で、超えたら読み切らずに止める。
 *     答えが出力の上限を超えたページは、件数を減らして読み直す。減らして読んだ回も、1ページに数える。
 *   `maxStdoutBytes` は、gh の標準出力の大きさの上限。超えたら、時間切れではなく、読めない答えとして扱う。
 *   `log` は、出力が上限を超えたときと、見分けられない Issue を飛ばしたときに、英語の1行を渡す。本文は渡さない。
 *   どれも `main.ts` が既定を渡し、テストは偽の gh と小さな上限を渡す。
 *   `registry` があれば、動いている gh を登録する。止めるときにまとめて止められ、更新の前の確かめが、動いている数に数える。
 * @returns Issue を読み、ラベルを作り、コメントを書く ports。
 */
export function createGhIssues(options: {
  readonly command: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs: number;
  readonly pageCap: number;
  readonly maxStdoutBytes: number;
  readonly log: (message: string) => void;
}): GithubIssues {
  // コメントは、PR に書くときと同じ書き方で書く。結果の読み替えも同じにして、結果の分からない書き込みを、試し直さないようにする。
  const writeComment = createCommentWriter(options);
  const closeIssue = createIssueCloser(options);

  // 出力が大きすぎて止めたことは、時間切れと分けて残す。文は固定で、出力の中身は書かない。
  const logTooLarge = () => {
    options.log(
      `Stopped gh: the output was larger than ${options.maxStdoutBytes} bytes`,
    );
  };
  // 出力が上限を超えたと残した、Issue のページ。収まるまで、回のたびには書かない。
  const oversized = new Set<string>();

  async function run(argv: readonly string[], onTooLarge = logTooLarge) {
    const env = ghQueryEnv(process.env);
    const result = await runCommandResult([options.command, ...argv], {
      cwd: tmpdir(),
      env,
      timeoutMs: options.timeoutMs,
      registry: options.registry,
      maxStdoutBytes: options.maxStdoutBytes,
    });
    if (result === "too_large") onTooLarge();
    return { result, envToken: usesEnvToken(env) };
  }

  async function readPage(
    owner: string,
    name: string,
    label: string,
    after: string | null,
  ): Promise<GithubAnswer<Page>> {
    // 出力が上限を超えた間は、次の小さい形で、同じ位置から読み直す。どの形でも超えれば、読めなかったものにする。
    const ask = (shape: PageShape) => {
      const argv = [
        "api",
        "graphql",
        "-f",
        `query=${issuesQuery(shape)}`,
        "-f",
        `owner=${owner}`,
        "-f",
        `name=${name}`,
        "-f",
        `label=${label}`,
        ...(after === null ? [] : ["-f", `after=${after}`]),
      ];
      // 超えたことは、下で、ページごとに1回だけ残す。
      return run(argv, () => undefined);
    };
    const [first, ...smaller] = PAGE_SHAPES;
    let outcome = await ask(first);
    const place = [owner, name, label, after ?? ""].join(" ");
    if (outcome.result !== "too_large") oversized.delete(place);
    else if (!oversized.has(place)) {
      oversized.add(place);
      logTooLarge();
    }
    for (const shape of smaller) {
      if (outcome.result !== "too_large") break;
      outcome = await ask(shape);
    }
    const answer = judgeGraphql(outcome.result, outcome.envToken);
    if (!answer.ok) return answer;
    const parsed = pageSchema.safeParse(answer.body);
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, failure: "gh_unexpected" };
  }

  // ログインしているユーザーが書いたコメントの本文を、ID でまとめて読む。引けなかったコメントは、`bodies` に入れない。
  // 断られたコメントは、消えたコメントと違い、今もあるかもしれない。呼ぶ側が分けられるように、`refused` に入れる。
  async function readCommentBodies(ids: readonly string[]): Promise<
    GithubAnswer<{
      readonly bodies: ReadonlyMap<string, string>;
      readonly refused: ReadonlySet<string>;
    }>
  > {
    const bodies = new Map<string, string>();
    const refused = new Set<string>();
    for (let start = 0; start < ids.length; start += BODY_CHUNK) {
      const chunk = ids.slice(start, start + BODY_CHUNK);
      const { result, envToken } = await run([
        "api",
        "graphql",
        "-f",
        `query=${COMMENT_BODY_QUERY}`,
        ...chunk.flatMap((id) => ["-f", `ids[]=${id}`]),
      ]);
      const answer = judgeGraphql(result, envToken);
      if (!answer.ok) return answer;
      const parsed = bodyAnswerSchema.safeParse(answer.body);
      if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
      for (const node of parsed.data.data.nodes) {
        const comment = bodyNodeSchema.safeParse(node);
        if (comment.success) bodies.set(comment.data.id, comment.data.body);
      }
      const isRefused = refusalsOf(answer.body);
      for (const [index, id] of chunk.entries()) {
        if (isRefused(index)) refused.add(id);
      }
    }
    return { ok: true, value: { bodies, refused } };
  }

  return {
    async readLabeledIssues(fullName, label) {
      // 外から来た値は、gh に渡す前に確かめる。
      if (!isFullName(fullName) || !LABEL_NAME.test(label)) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const slash = fullName.indexOf("/");
      const owner = fullName.slice(0, slash);
      const name = fullName.slice(slash + 1);
      const issues = new Map<string, GithubIssue | UnreadableIssue>();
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
        // 読めないリポジトリ(見つからない、権限がない)は、Issue がないのではなく、読めなかったことである。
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
        for (const node of repository.issues.nodes) {
          const issue = toIssue(node, repository.nameWithOwner);
          if (issue === undefined) skipped += 1;
          else if (!issues.has(issue.id)) issues.set(issue.id, issue);
        }
        const { pageInfo } = repository.issues;
        if (!pageInfo.hasNextPage || round >= options.pageCap) {
          if (skipped > 0) {
            options.log(
              `Skipped ${skipped} Issue(s) of ${fullName}: their shape could not be read`,
            );
          }
          return {
            ok: true,
            value: {
              viewerId: first.viewerId,
              repository: { id: first.id, fullName: first.fullName },
              labelExists: first.labelExists,
              issues: [...issues.values()],
              // 上限に達しても次のページがあれば、読んだところまでを返して、読み切れなかったことを伝える。
              truncated: pageInfo.hasNextPage,
            } satisfies LabeledIssues,
          };
        }
        after = pageInfo.endCursor;
      }
    },

    async createLabel(fullName, label): Promise<LabelAnswer> {
      if (!isFullName(fullName) || !LABEL_NAME.test(label)) {
        return { ok: false, failure: "refused" };
      }
      const { result, envToken } = await run([
        "label",
        "create",
        "--repo",
        fullName,
        "--color",
        LABEL_COLOR,
        "--description",
        LABEL_DESCRIPTION,
        "--",
        label,
      ]);
      if (result === "not_started") return { ok: false, failure: "gh_missing" };
      if (result === "stopped") return { ok: false, failure: "gh_timeout" };
      if (result === "too_large")
        return { ok: false, failure: "gh_unexpected" };
      if (result.exitCode === EXIT_OK) return { ok: true, outcome: "created" };
      if (result.exitCode === EXIT_AUTH_REQUIRED) {
        return { ok: false, failure: "gh_unauthenticated" };
      }
      if (result.exitCode !== EXIT_FAILED) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const { stderr } = result;
      // 大文字と小文字だけが違うラベルも、すでにある。GitHub は、ラベルの名前を大文字と小文字で区別しない。
      if (ALREADY_EXISTS.test(stderr)) return { ok: true, outcome: "exists" };
      if (stderr.includes(HTTP_UNAUTHORIZED)) {
        return {
          ok: false,
          failure: envToken ? "gh_token_rejected" : "gh_unauthenticated",
        };
      }
      if (RATE_LIMIT_TEXT.test(stderr)) {
        return { ok: false, failure: "gh_rate_limited" };
      }
      if (HTTP_CLIENT_ERROR.test(stderr))
        return { ok: false, failure: "refused" };
      if (NETWORK_TEXT.test(stderr))
        return { ok: false, failure: "gh_network" };
      return { ok: false, failure: "gh_unexpected" };
    },

    async readIssueStates(ids) {
      const states = new Map<string, IssueState>();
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
        // 消えた Issue は `NOT_FOUND`、組織に断られた Issue は `FORBIDDEN` の誤りと null で返る。どちらも答えとして読み、状態の分からないものとして飛ばす。
        // 読めない1件のために、ほかの Issue の状態まで失わないため。
        const answer = judgeGraphql(result, envToken);
        if (!answer.ok) return answer;
        const parsed = stateAnswerSchema.safeParse(answer.body);
        if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
        for (const node of parsed.data.data.nodes) {
          const issue = stateNodeSchema.safeParse(node);
          if (issue.success) {
            states.set(
              issue.data.id,
              issue.data.state === "OPEN" ? "open" : "closed",
            );
          }
        }
      }
      return { ok: true, value: states };
    },

    async readIssueChanges(requests) {
      const facts = new Map<string, IssueChangeFacts>();
      // 外から来た値は、gh に渡す前に確かめる。
      if (!requests.every((request) => NODE_ID.test(request.id))) {
        return { ok: false, failure: "gh_unexpected" };
      }
      const sinceOf = new Map(
        requests.map((request) => [request.id, request.since]),
      );
      const ids = requests.map((request) => request.id);
      // 形が読めなかった Issue の数。GitHub の側の形が変わったとき、気づけるようにする。
      let unreadable = 0;
      for (let start = 0; start < ids.length; start += CHANGE_CHUNK) {
        const { result, envToken } = await run([
          "api",
          "graphql",
          "-f",
          `query=${CHANGE_QUERY}`,
          ...ids
            .slice(start, start + CHANGE_CHUNK)
            .flatMap((id) => ["-f", `ids[]=${id}`]),
        ]);
        // 消えた Issue は `NOT_FOUND`、組織に断られた Issue は `FORBIDDEN` の誤りと null で返る。どちらも答えとして読み、飛ばす。
        // 読めない1件のために、ほかの Issue の変化まで失わないため。
        const answer = judgeGraphql(result, envToken);
        if (!answer.ok) return answer;
        const parsed = changeAnswerSchema.safeParse(answer.body);
        if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
        const { viewer, nodes } = parsed.data.data;
        const isRefused = refusalsOf(answer.body);
        const issues = nodes.flatMap((node, index) => {
          // 一部の欄だけを断られた Issue も飛ばす。null の欄を、編集がないことと読み違えないため。
          if (isRefused(index)) return [];
          const issue = changeNodeSchema.safeParse(node);
          if (!issue.success && isIssueNode(node)) unreadable += 1;
          const since = issue.success ? sinceOf.get(issue.data.id) : undefined;
          return issue.success && since !== undefined
            ? [{ issue: issue.data, since }]
            : [];
        });
        // 本文は、ログインしているユーザーが書いたコメントのうち、起点より後のものだけを読む。
        // 起点以前のコメントは、変化に数えないので、ファクトリーのものか分ける要がない。ほかの人のコメントの本文は、読まない。
        const isOwn = (comment: { readonly author: GithubActor }) =>
          comment.author.kind === "user" && comment.author.id === viewer.id;
        const isNew = (comment: { readonly createdAt: Date }, since: Date) =>
          comment.createdAt.getTime() > since.getTime();
        const read = await readCommentBodies(
          issues.flatMap(({ issue, since }) =>
            issue.comments.nodes
              .filter((comment) => isOwn(comment) && isNew(comment, since))
              .map((comment) => comment.id),
          ),
        );
        if (!read.ok) return read;
        const { bodies, refused } = read.value;
        for (const { issue, since } of issues) {
          // 本文を断られたコメントがあれば、ファクトリーのものか分けられず、数が決まらない。Issue ごと飛ばす。
          if (issue.comments.nodes.some(({ id }) => refused.has(id))) continue;
          const commentTimes = issue.comments.nodes
            .filter((comment) => {
              if (!isOwn(comment)) return true;
              // 起点以前の自分のコメントは、本文を読まずに外す。判定も、起点より後のものしか数えない。
              if (!isNew(comment, since)) return false;
              const body = bodies.get(comment.id);
              // 本文を読んでいる間に消えたコメントは、数えない。
              return (
                body !== undefined &&
                !isFactoryComment({ author: comment.author, body }, viewer.id)
              );
            })
            .map((comment) => comment.createdAt);
          facts.set(issue.id, {
            bodyEditedAt: latestBodyEdit(issue),
            commentTimes,
          });
        }
      }
      // 件数だけを書く。形の誤りの文も、Issue の中身も書かない。
      if (unreadable > 0) {
        options.log(
          `Skipped ${unreadable} Issue(s) in the change check: their shape could not be read`,
        );
      }
      return { ok: true, value: facts };
    },

    commentOnIssue({ issueId, body }) {
      return writeComment({ subjectId: issueId, body });
    },

    closeIssue(issueId) {
      return closeIssue(issueId);
    },
  };
}
