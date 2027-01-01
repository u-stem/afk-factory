import { z } from "zod";

import type {
  GithubReader,
  IssueDetail,
  ItemStanding,
  PullRequestCheck,
  PullRequestContent,
  PullRequestDetail,
  PullRequestStanding,
  Viewed,
} from "@/server/application/ports/github-reader";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { GhFailure } from "@/server/domain/gh-failure";
import { isFullName } from "@/server/domain/repository-name";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  EXIT_FAILED,
  EXIT_OK,
  judgeGraphql,
  parseJson,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import {
  ISSUE_AUTHOR_QUERY,
  ISSUE_LIST_QUERY,
  ISSUE_STATES,
  ISSUE_STATES_OF,
  LIST_LIMIT_MAX,
  parseIssueList,
  parseIssueStanding,
  parsePullRequestList,
  parsePullRequestStanding,
  PULL_REQUEST_AUTHOR_QUERY,
  PULL_REQUEST_LIST_QUERY,
  PULL_REQUEST_STATES,
  PULL_REQUEST_STATES_OF,
} from "@/server/infrastructure/gh/gh-reader-graphql";
import { judgeRest } from "@/server/infrastructure/gh/gh-rest-outcome";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// `--json` に頼むフィールド。読まない項目は頼まず、応答を小さく保つ。
// PR と Issue 自体の、書いた人の立場は、`--json` にない。GraphQL で読む(`gh-reader-graphql.ts`)。
const PULL_REQUEST_SUMMARY_FIELDS =
  "number,title,state,isDraft,author,headRefName,baseRefName,labels,createdAt,updatedAt,url";
const PULL_REQUEST_DETAIL_FIELDS = `${PULL_REQUEST_SUMMARY_FIELDS},headRefOid,body,mergeable,additions,deletions,changedFiles,files,comments,reviews,statusCheckRollup`;
const ISSUE_SUMMARY_FIELDS =
  "number,title,state,author,labels,createdAt,updatedAt,url";
const ISSUE_DETAIL_FIELDS = `${ISSUE_SUMMARY_FIELDS},body,comments`;

// 番号の PR や Issue がないときに、gh 2.108.0 が標準エラーに出す文(終了コードは 1)。
// `gh pr view` と `gh pr diff` は `a PullRequest`、`gh issue view` は `an issue or pull request` と出す。
// リポジトリがない、または見えないときの `a Repository` は含めない。呼ぶ側の問題として、失敗の種類にする。
const NUMBER_NOT_FOUND =
  /Could not resolve to (?:a PullRequest|an issue or pull request) with the number of \d+/;

// PR の URL の末尾。`gh issue view` は PR の番号を渡すと、エラーにせず PR を返すので、URL で見分ける。
const PULL_REQUEST_URL = /\/pull\/\d+$/;

// `gh --json` が返す、書いた人のログイン名。アカウントが消えていると、`author` が null か、`login` が空になる。
// ボットは `app/<名前>` で返る。コメントとレビューの書いた人は、ボットにも `app/` が付かず、種類も分からない。
const ghLoginSchema = z
  .object({ login: z.string().optional() })
  .nullish()
  .transform((author) => {
    const login = author?.login;
    return login === undefined || login === "" ? null : login;
  });

const labelsSchema = z
  .array(z.object({ name: z.string() }))
  .transform((labels) => labels.map((label) => label.name));

// 値がない、または空文字のとき null にする。終わっていない CheckRun は、`conclusion` が空文字になる。
// 提出前のレビューも、`submittedAt` がないか空になる。
const optionalText = z
  .string()
  .nullish()
  .transform((value) =>
    value === undefined || value === null || value === "" ? null : value,
  );

// 会話のコメントとレビューの立場。ないか空なら、読めなかったものとして null にする(渡してよい立場に数えない)。
const commentsSchema = z.array(
  z.object({
    author: ghLoginSchema,
    authorAssociation: optionalText,
    body: z.string(),
    createdAt: z.string(),
  }),
);

const pullRequestSummaryShape = {
  number: z.number().int(),
  title: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean(),
  author: ghLoginSchema,
  headRefName: z.string(),
  baseRefName: z.string(),
  labels: labelsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  url: z.string(),
};

// CI の状態と結論は、小文字の英字と `_` だけにする。GitHub の値は大文字で返るので、小文字にしてから確かめる。
// 形の違う値は、固定の `other` にする。書いた人のワークフローが決める文字列を、件数の欄(`checkCounts`)に通さないため。
const CHECK_STATE = /^[a-z_]+$/;

function checkState(value: string): string {
  const lowered = value.toLowerCase();
  return CHECK_STATE.test(lowered) ? lowered : "other";
}

// `optionalText` を、`checkState` の形にしたもの。
const optionalLowercase = optionalText.transform((value) =>
  value === null ? null : checkState(value),
);

// `statusCheckRollup` は、CheckRun(`name`、`status`、`conclusion`)と、
// StatusContext(`context`、`state`)が混ざる。後者は、CheckRun の形に寄せる。
const checkSchema = z.discriminatedUnion("__typename", [
  z
    .object({
      __typename: z.literal("CheckRun"),
      name: z.string(),
      status: z.string(),
      conclusion: optionalLowercase,
    })
    .transform((check): PullRequestCheck => ({
      name: check.name,
      status: checkState(check.status),
      conclusion: check.conclusion,
    })),
  z
    .object({
      __typename: z.literal("StatusContext"),
      context: z.string(),
      state: z.string(),
    })
    .transform((status): PullRequestCheck => {
      const state = checkState(status.state);
      const pending = state === "pending" || state === "expected";
      return {
        name: status.context,
        status: pending ? "pending" : "completed",
        conclusion: pending ? null : state,
      };
    }),
]);

const pullRequestDetailSchema = z.object({
  ...pullRequestSummaryShape,
  headRefOid: z.string(),
  body: z.string(),
  mergeable: z.string(),
  additions: z.number().int(),
  deletions: z.number().int(),
  changedFiles: z.number().int(),
  files: z.array(
    z.object({
      path: z.string(),
      additions: z.number().int(),
      deletions: z.number().int(),
    }),
  ),
  comments: commentsSchema,
  reviews: z.array(
    z.object({
      author: ghLoginSchema,
      authorAssociation: optionalText,
      state: z.string(),
      body: z.string(),
      submittedAt: optionalText,
    }),
  ),
  statusCheckRollup: z.array(checkSchema),
});

const issueDetailSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  state: z.enum(["OPEN", "CLOSED"]),
  author: ghLoginSchema,
  labels: labelsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  url: z.string(),
  body: z.string(),
  comments: commentsSchema,
});

// `gh issue view` が PR を返したかを見分けるため、URL だけを先に読む。
const urlOnlySchema = z.object({ url: z.string() });

// `gh pr view` が読んだ中身を、書いた人の事実を持たない、PR の中身にする。
function toPullRequestContent(
  raw: z.infer<typeof pullRequestDetailSchema>,
): PullRequestContent {
  return {
    number: raw.number,
    title: raw.title,
    state: PULL_REQUEST_STATES[raw.state],
    draft: raw.isDraft,
    author: raw.author,
    head: raw.headRefName,
    base: raw.baseRefName,
    labels: raw.labels,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    url: raw.url,
    headSha: raw.headRefOid,
    body: raw.body,
    mergeable: raw.mergeable.toLowerCase(),
    additions: raw.additions,
    deletions: raw.deletions,
    changedFiles: raw.changedFiles,
    files: raw.files,
    checks: raw.statusCheckRollup,
    comments: raw.comments,
    reviews: raw.reviews.map((review) => ({
      ...review,
      state: review.state.toLowerCase(),
    })),
  };
}

// 中身に、GraphQL が読んだ、書いた人の事実を足して、PR の中身にする。書いた人は、事実のほうを使う。
function toPullRequestDetail(
  raw: z.infer<typeof pullRequestDetailSchema>,
  standing: PullRequestStanding,
): PullRequestDetail {
  return { ...toPullRequestContent(raw), ...standing };
}

// 同じく、Issue の中身にする。
function toIssueDetail(
  raw: z.infer<typeof issueDetailSchema>,
  standing: ItemStanding,
): IssueDetail {
  return {
    number: raw.number,
    title: raw.title,
    state: ISSUE_STATES[raw.state],
    ...standing,
    labels: raw.labels,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    url: raw.url,
    body: raw.body,
    comments: raw.comments,
  };
}

// gh を1回動かした結果の読み替え。
type Judged =
  | { readonly kind: "stdout"; readonly stdout: string }
  | { readonly kind: "not_found" }
  | { readonly kind: "failed"; readonly failure: GhFailure };

type Read = Exclude<Judged, { readonly kind: "not_found" }>;

const UNEXPECTED: GithubAnswer<never> = {
  ok: false,
  failure: "gh_unexpected",
};

function isPositiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1;
}

// 一覧の件数。GraphQL の1回の問い合わせで読める上限(`LIST_LIMIT_MAX`)を超えたら、読まずに断る。
function isListLimit(value: number): boolean {
  return isPositiveInteger(value) && value <= LIST_LIMIT_MAX;
}

/**
 * `gh` で、リポジトリの PR と Issue を読む `GithubReader` を作る。
 *
 * 認証は利用者の `gh` のログインに任せる。読むだけで、GitHub に書く呼び出しはしない。
 * 一覧は、`gh api graphql` の1回の問い合わせで読む。PR と Issue 自体の、書いた人の立場(`authorAssociation`)が、
 * `gh pr list` と `gh issue list` の `--json` にないため。
 * 中身は、`--json` を付けた `gh pr view` と `gh issue view` と、書いた人の立場を読む `gh api graphql` を、並べて動かす。
 * 差分は `gh pr diff`。どちらかが失敗すれば、失敗にする。立場が読めないまま、中身を返さない。
 * `gh pr` と `gh issue` は `-R <owner/name>` を付ける。`gh api graphql` は、リポジトリを変数で渡す。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 外から来た文字列は、引数の値として渡す。問い合わせの文には埋め込まない。番号と件数は、安全な正の整数だけを、文字列にして渡す。
 * 形の違う `fullName`、番号、件数は、gh を動かさずに `gh_unexpected` にする。
 * 番号の PR や Issue がなければ(`gh` は、終了コード 1 と、標準エラーの `Could not resolve to a PullRequest …`)、値は null にする。
 * `gh issue view` は PR の番号でも PR を返すので、URL が `/pull/<番号>` なら null にする。
 * 読めた中身に、立場が読めなかった(PR や Issue がない)ときは、`gh_unexpected` にする。
 * リポジトリが見つからない、権限がない、差分が大きすぎるなどの 4xx は、`gh_unexpected` にする。
 * 標準出力の大きさに上限があり、超えたら読めなかったものとして扱う(時間切れとは分ける)。
 * そのほかの失敗の種類は、`judgeRest` と `judgeGraphql` が決める。答えの形が読めなければ `gh_unexpected` にする。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `timeoutMs` は、gh を1回動かすのを諦めるまでのミリ秒。
 *   `maxStdoutBytes` は、gh の標準出力の大きさの上限。超えたら、時間切れではなく、読めない答えとして扱う。
 *   `log` は、出力が上限を超えて止めたときに、英語の1行を渡す。出力の中身は渡さない。
 *   どれも `main.ts` が既定を渡し、テストは偽の gh と小さな上限を渡す。
 *   `registry` があれば、動いている gh を登録する。止めるときにまとめて止められ、更新の前の確かめが、動いている数に数える。
 * @returns PR と Issue を読む ports。
 */
export function createGhReader(options: {
  readonly command: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs: number;
  readonly maxStdoutBytes: number;
  readonly log: (message: string) => void;
}): GithubReader {
  // gh を1回動かす。
  async function spawnGh(args: readonly string[]) {
    const env = ghQueryEnv(process.env);
    const result = await runCommandResult([options.command, ...args], {
      cwd: privateTemp(),
      env,
      timeoutMs: options.timeoutMs,
      registry: options.registry,
      maxStdoutBytes: options.maxStdoutBytes,
    });
    // 出力が大きすぎて止めたことは、時間切れと分けて残す。文は固定で、出力の中身は書かない。
    if (result === "too_large") {
      options.log(
        `Stopped gh: the output of gh ${args[0]} ${args[1]} was larger than ${options.maxStdoutBytes} bytes`,
      );
    }
    return { result, env };
  }

  // GraphQL の問い合わせを1回動かして、答えの本文を返す。`NOT_FOUND` の誤りが添う答えも、本文として返す(`judgeGraphql`)。
  async function queryGraphql(
    query: string,
    variables: readonly string[],
  ): Promise<GithubAnswer<unknown>> {
    const { result, env } = await spawnGh([
      "api",
      "graphql",
      "-f",
      `query=${query}`,
      ...variables,
    ]);
    const answer = judgeGraphql(result, usesEnvToken(env));
    return answer.ok
      ? { ok: true, value: answer.body }
      : { ok: false, failure: answer.failure };
  }

  // 問い合わせの変数。`-F` は `@` で始まる値をファイルとして読むので、外から来た値には使わない。
  // 番号と件数だけを `-F` で渡す。安全な正の整数の文字列で、数として読ませる。
  function repositoryVariables(fullName: string): string[] {
    const slash = fullName.indexOf("/");
    return [
      "-f",
      `owner=${fullName.slice(0, slash)}`,
      "-f",
      `name=${fullName.slice(slash + 1)}`,
    ];
  }

  // `gh pr view` で、PR の中身を読む。立場は、含まれない。番号の PR がなければ null。
  async function viewPullRequest(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<z.infer<typeof pullRequestDetailSchema> | null>> {
    const judged = await execute(
      [
        "pr",
        "view",
        String(number),
        "-R",
        fullName,
        "--json",
        PULL_REQUEST_DETAIL_FIELDS,
      ],
      true,
    );
    return parseWithMissing(judged, (stdout) => {
      const parsed = pullRequestDetailSchema.safeParse(parseJson(stdout));
      return parsed.success ? parsed.data : undefined;
    });
  }

  // PR を書いた人と、ブランチの事実を読む。
  async function readPullRequestStanding(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<Viewed<PullRequestStanding> | null>> {
    const answer = await queryGraphql(PULL_REQUEST_AUTHOR_QUERY, [
      ...repositoryVariables(fullName),
      "-F",
      `number=${number}`,
    ]);
    if (!answer.ok) return answer;
    const standing = parsePullRequestStanding(answer.value);
    return standing === undefined ? UNEXPECTED : { ok: true, value: standing };
  }

  // Issue を書いた人の事実を読む。
  async function readIssueStanding(
    fullName: string,
    number: number,
  ): Promise<GithubAnswer<Viewed<ItemStanding> | null>> {
    const answer = await queryGraphql(ISSUE_AUTHOR_QUERY, [
      ...repositoryVariables(fullName),
      "-F",
      `number=${number}`,
    ]);
    if (!answer.ok) return answer;
    const standing = parseIssueStanding(answer.value);
    return standing === undefined ? UNEXPECTED : { ok: true, value: standing };
  }

  // `canBeMissing` が真のときだけ、番号がないことを、失敗ではなく `not_found` にする。
  function execute(args: readonly string[], canBeMissing: false): Promise<Read>;
  function execute(
    args: readonly string[],
    canBeMissing: true,
  ): Promise<Judged>;
  async function execute(
    args: readonly string[],
    canBeMissing: boolean,
  ): Promise<Judged> {
    const { result, env } = await spawnGh(args);
    if (result === "too_large") {
      return { kind: "failed", failure: "gh_unexpected" };
    }
    if (typeof result === "object") {
      if (result.exitCode === EXIT_OK) {
        return { kind: "stdout", stdout: result.stdout };
      }
      if (
        canBeMissing &&
        result.exitCode === EXIT_FAILED &&
        NUMBER_NOT_FOUND.test(result.stderr)
      ) {
        return { kind: "not_found" };
      }
    }
    // 終了コードが 0 でない結果だけが、ここに来る。`judgeRest` の `body` にはならない。
    const judged = judgeRest(result, usesEnvToken(env));
    return {
      kind: "failed",
      failure: judged.kind === "failed" ? judged.failure : "gh_unexpected",
    };
  }

  function parse<T>(
    read: Read,
    parseStdout: (stdout: string) => T | undefined,
  ): GithubAnswer<T> {
    if (read.kind === "failed") return { ok: false, failure: read.failure };
    const value = parseStdout(read.stdout);
    return value === undefined ? UNEXPECTED : { ok: true, value };
  }

  function parseWithMissing<T>(
    judged: Judged,
    parseStdout: (stdout: string) => T | undefined,
  ): GithubAnswer<T | null> {
    return judged.kind === "not_found"
      ? { ok: true, value: null }
      : parse(judged, parseStdout);
  }

  return {
    async listPullRequests(fullName, filter) {
      if (!isFullName(fullName) || !isListLimit(filter.limit)) {
        return UNEXPECTED;
      }
      const answer = await queryGraphql(PULL_REQUEST_LIST_QUERY, [
        ...repositoryVariables(fullName),
        "-F",
        `first=${filter.limit}`,
        ...PULL_REQUEST_STATES_OF[filter.state].flatMap((state) => [
          "-f",
          `states[]=${state}`,
        ]),
      ]);
      if (!answer.ok) return answer;
      const list = parsePullRequestList(answer.value);
      return list === undefined ? UNEXPECTED : { ok: true, value: list };
    },

    async readPullRequest(fullName, number) {
      if (!isFullName(fullName) || !isPositiveInteger(number)) {
        return UNEXPECTED;
      }
      // 中身と立場は、続けずに並べて読む。立場が読めなければ、中身も返さない。
      const [detail, standing] = await Promise.all([
        viewPullRequest(fullName, number),
        readPullRequestStanding(fullName, number),
      ]);
      if (!detail.ok) return detail;
      if (detail.value === null) return { ok: true, value: null };
      if (!standing.ok) return standing;
      // 中身を読めた PR が、立場を読む問い合わせにはない。読み違いとして、中身を返さない。
      if (standing.value === null) return UNEXPECTED;
      return {
        ok: true,
        value: {
          viewerLogin: standing.value.viewerLogin,
          value: toPullRequestDetail(detail.value, standing.value.value),
        },
      };
    },

    async readPullRequestContent(fullName, number) {
      if (!isFullName(fullName) || !isPositiveInteger(number)) {
        return UNEXPECTED;
      }
      const detail = await viewPullRequest(fullName, number);
      if (!detail.ok) return detail;
      // 書いた人の事実は読まない。
      return {
        ok: true,
        value:
          detail.value === null ? null : toPullRequestContent(detail.value),
      };
    },

    async readPullRequestAuthor(fullName, number) {
      if (!isFullName(fullName) || !isPositiveInteger(number)) {
        return UNEXPECTED;
      }
      return readPullRequestStanding(fullName, number);
    },

    async readPullRequestDiff(fullName, number) {
      if (!isFullName(fullName) || !isPositiveInteger(number)) {
        return UNEXPECTED;
      }
      const judged = await execute(
        ["pr", "diff", String(number), "-R", fullName],
        true,
      );
      return parseWithMissing(judged, (stdout) => stdout);
    },

    async listIssues(fullName, filter) {
      if (!isFullName(fullName) || !isListLimit(filter.limit)) {
        return UNEXPECTED;
      }
      const answer = await queryGraphql(ISSUE_LIST_QUERY, [
        ...repositoryVariables(fullName),
        "-F",
        `first=${filter.limit}`,
        ...ISSUE_STATES_OF[filter.state].flatMap((state) => [
          "-f",
          `states[]=${state}`,
        ]),
      ]);
      if (!answer.ok) return answer;
      const list = parseIssueList(answer.value);
      return list === undefined ? UNEXPECTED : { ok: true, value: list };
    },

    async readIssue(fullName, number) {
      if (!isFullName(fullName) || !isPositiveInteger(number)) {
        return UNEXPECTED;
      }
      // 中身と立場は、続けずに並べて読む。立場が読めなければ、中身も返さない。
      const [judged, standing] = await Promise.all([
        execute(
          [
            "issue",
            "view",
            String(number),
            "-R",
            fullName,
            "--json",
            ISSUE_DETAIL_FIELDS,
          ],
          true,
        ),
        readIssueStanding(fullName, number),
      ]);
      const detail = parseWithMissing(
        judged,
        (stdout): z.infer<typeof issueDetailSchema> | null | undefined => {
          const body = parseJson(stdout);
          // PR の番号を渡されると、gh は PR を返す。Issue ではないので、ないものとして扱う。
          const url = urlOnlySchema.safeParse(body).data?.url;
          if (url !== undefined && PULL_REQUEST_URL.test(url)) return null;
          const parsed = issueDetailSchema.safeParse(body);
          return parsed.success ? parsed.data : undefined;
        },
      );
      if (!detail.ok) return detail;
      if (detail.value === null) return { ok: true, value: null };
      if (!standing.ok) return standing;
      // 中身を読めた Issue が、立場を読む問い合わせにはない。読み違いとして、中身を返さない。
      if (standing.value === null) return UNEXPECTED;
      return {
        ok: true,
        value: {
          viewerLogin: standing.value.viewerLogin,
          value: toIssueDetail(detail.value, standing.value.value),
        },
      };
    },
  };
}
