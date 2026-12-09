import { tmpdir } from "node:os";

import { z } from "zod";

import type {
  GithubReader,
  IssueDetail,
  IssueState,
  IssueSummary,
  PullRequestCheck,
  PullRequestDetail,
  PullRequestState,
  PullRequestSummary,
} from "@/server/application/ports/github-reader";
import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import type { GhFailure } from "@/server/domain/gh-failure";
import { isFullName } from "@/server/domain/repository-name";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  EXIT_FAILED,
  EXIT_OK,
  parseJson,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { judgeRest } from "@/server/infrastructure/gh/gh-rest-outcome";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// `--json` に頼むフィールド。読まない項目は頼まず、応答を小さく保つ。
const PULL_REQUEST_SUMMARY_FIELDS =
  "number,title,state,isDraft,author,headRefName,baseRefName,labels,createdAt,updatedAt,url";
const PULL_REQUEST_DETAIL_FIELDS = `${PULL_REQUEST_SUMMARY_FIELDS},headRefOid,body,mergeable,additions,deletions,changedFiles,files,comments,reviews,statusCheckRollup`;
const ISSUE_SUMMARY_FIELDS =
  "number,title,state,author,labels,createdAt,updatedAt,url";
const ISSUE_DETAIL_FIELDS = `${ISSUE_SUMMARY_FIELDS},body,comments`;

// 番号の PR や Issue がないときに、gh 2.106.0 が標準エラーに出す文(終了コードは 1)。
// `gh pr view` と `gh pr diff` は `a PullRequest`、`gh issue view` は `an issue or pull request` と出す。
// リポジトリがない、または見えないときの `a Repository` は含めない。呼ぶ側の問題として、失敗の種類にする。
const NUMBER_NOT_FOUND =
  /Could not resolve to (?:a PullRequest|an issue or pull request) with the number of \d+/;

// PR の URL の末尾。`gh issue view` は PR の番号を渡すと、エラーにせず PR を返すので、URL で見分ける。
const PULL_REQUEST_URL = /\/pull\/\d+$/;

const PULL_REQUEST_STATES: Readonly<
  Record<"OPEN" | "CLOSED" | "MERGED", PullRequestState>
> = { OPEN: "open", CLOSED: "closed", MERGED: "merged" };

const ISSUE_STATES: Readonly<Record<"OPEN" | "CLOSED", IssueState>> = {
  OPEN: "open",
  CLOSED: "closed",
};

// 書いた人。アカウントが消えていると、`author` が null か、`login` が空になる。
const authorSchema = z
  .object({ login: z.string().optional() })
  .nullish()
  .transform((author) => {
    const login = author?.login;
    return login === undefined || login === "" ? null : login;
  });

const labelsSchema = z
  .array(z.object({ name: z.string() }))
  .transform((labels) => labels.map((label) => label.name));

const commentsSchema = z.array(
  z.object({
    author: authorSchema,
    body: z.string(),
    createdAt: z.string(),
  }),
);

const pullRequestSummaryShape = {
  number: z.number().int(),
  title: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]),
  isDraft: z.boolean(),
  author: authorSchema,
  headRefName: z.string(),
  baseRefName: z.string(),
  labels: labelsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  url: z.string(),
};

const pullRequestSummarySchema = z.object(pullRequestSummaryShape);

// 値がない、または空文字のとき null にする。終わっていない CheckRun は、`conclusion` が空文字になる。
// 提出前のレビューも、`submittedAt` がないか空になる。
const optionalText = z
  .string()
  .nullish()
  .transform((value) =>
    value === undefined || value === null || value === "" ? null : value,
  );

// `optionalText` を小文字にしたもの。GitHub の `conclusion` は大文字で返る。
const optionalLowercase = optionalText.transform((value) =>
  value === null ? null : value.toLowerCase(),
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
      status: check.status.toLowerCase(),
      conclusion: check.conclusion,
    })),
  z
    .object({
      __typename: z.literal("StatusContext"),
      context: z.string(),
      state: z.string(),
    })
    .transform((status): PullRequestCheck => {
      const state = status.state.toLowerCase();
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
      author: authorSchema,
      state: z.string(),
      body: z.string(),
      submittedAt: optionalText,
    }),
  ),
  statusCheckRollup: z.array(checkSchema),
});

const issueSummaryShape = {
  number: z.number().int(),
  title: z.string(),
  state: z.enum(["OPEN", "CLOSED"]),
  author: authorSchema,
  labels: labelsSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  url: z.string(),
};

const issueSummarySchema = z.object(issueSummaryShape);

const issueDetailSchema = z.object({
  ...issueSummaryShape,
  body: z.string(),
  comments: commentsSchema,
});

// `gh issue view` が PR を返したかを見分けるため、URL だけを先に読む。
const urlOnlySchema = z.object({ url: z.string() });

function toPullRequestSummary(
  raw: z.infer<typeof pullRequestSummarySchema>,
): PullRequestSummary {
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
  };
}

function toIssueSummary(raw: z.infer<typeof issueSummarySchema>): IssueSummary {
  return {
    number: raw.number,
    title: raw.title,
    state: ISSUE_STATES[raw.state],
    author: raw.author,
    labels: raw.labels,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    url: raw.url,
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

/**
 * `gh pr` と `gh issue` で、リポジトリの PR と Issue を読む `GithubReader` を作る。
 *
 * 認証は利用者の `gh` のログインに任せる。読むだけで、GitHub に書く呼び出しはしない。
 * `gh api graphql` ではなく、`--json` を付けた `gh pr list`、`gh pr view`、`gh pr diff`、`gh issue list`、`gh issue view` を使う。
 * どれも `-R <owner/name>` を付ける。作業フォルダは、git の文脈のない一時フォルダにする。
 * サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 外から来た文字列は、引数の値として渡す。番号と件数は、安全な正の整数だけを、文字列にして渡す。
 * 形の違う `fullName`、番号、件数は、gh を動かさずに `gh_unexpected` にする。
 * 番号の PR や Issue がなければ(終了コード 1 と、標準エラーの `Could not resolve to a PullRequest …`)、値は null にする。
 * `gh issue view` は PR の番号でも PR を返すので、URL が `/pull/<番号>` なら null にする。
 * リポジトリが見つからない、権限がない、差分が大きすぎるなどの 4xx は、`gh_unexpected` にする。
 * 標準出力の大きさに上限があり、超えたら読めなかったものとして扱う(時間切れとは分ける)。
 * そのほかの失敗の種類は、`judgeRest` が決める。答えの形が読めなければ `gh_unexpected` にする。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `timeoutMs` は、gh を1回動かすのを諦めるまでのミリ秒。
 *   `maxStdoutBytes` は、gh の標準出力の大きさの上限。超えたら、時間切れではなく、読めない答えとして扱う。
 *   `log` は、出力が上限を超えて止めたときに、英語の1行を渡す。出力の中身は渡さない。
 *   どれも `main.ts` が既定を渡し、テストは偽の gh と小さな上限を渡す。
 * @returns PR と Issue を読む ports。
 */
export function createGhReader(options: {
  readonly command: string;
  readonly timeoutMs: number;
  readonly maxStdoutBytes: number;
  readonly log: (message: string) => void;
}): GithubReader {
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
    const env = ghQueryEnv(process.env);
    const result = await runCommandResult([options.command, ...args], {
      cwd: tmpdir(),
      env,
      timeoutMs: options.timeoutMs,
      maxStdoutBytes: options.maxStdoutBytes,
    });
    // 出力が大きすぎて止めたことは、時間切れと分けて残す。文は固定で、出力の中身は書かない。
    if (result === "too_large") {
      options.log(
        `Stopped gh: the output of gh ${args[0]} ${args[1]} was larger than ${options.maxStdoutBytes} bytes`,
      );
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
      if (!isFullName(fullName) || !isPositiveInteger(filter.limit)) {
        return UNEXPECTED;
      }
      const read = await execute(
        [
          "pr",
          "list",
          "-R",
          fullName,
          "--state",
          filter.state,
          "--limit",
          String(filter.limit),
          "--json",
          PULL_REQUEST_SUMMARY_FIELDS,
        ],
        false,
      );
      return parse(read, (stdout) => {
        const parsed = z
          .array(pullRequestSummarySchema)
          .safeParse(parseJson(stdout));
        return parsed.success
          ? parsed.data.map(toPullRequestSummary)
          : undefined;
      });
    },

    async readPullRequest(fullName, number) {
      if (!isFullName(fullName) || !isPositiveInteger(number)) {
        return UNEXPECTED;
      }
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
      return parseWithMissing(
        judged,
        (stdout): PullRequestDetail | undefined => {
          const parsed = pullRequestDetailSchema.safeParse(parseJson(stdout));
          if (!parsed.success) return undefined;
          const raw = parsed.data;
          return {
            ...toPullRequestSummary(raw),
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
        },
      );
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
      if (!isFullName(fullName) || !isPositiveInteger(filter.limit)) {
        return UNEXPECTED;
      }
      const read = await execute(
        [
          "issue",
          "list",
          "-R",
          fullName,
          "--state",
          filter.state,
          "--limit",
          String(filter.limit),
          "--json",
          ISSUE_SUMMARY_FIELDS,
        ],
        false,
      );
      return parse(read, (stdout) => {
        const parsed = z.array(issueSummarySchema).safeParse(parseJson(stdout));
        return parsed.success ? parsed.data.map(toIssueSummary) : undefined;
      });
    },

    async readIssue(fullName, number) {
      if (!isFullName(fullName) || !isPositiveInteger(number)) {
        return UNEXPECTED;
      }
      const judged = await execute(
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
      );
      return parseWithMissing(
        judged,
        (stdout): IssueDetail | null | undefined => {
          const body = parseJson(stdout);
          // PR の番号を渡されると、gh は PR を返す。Issue ではないので、ないものとして扱う。
          const url = urlOnlySchema.safeParse(body).data?.url;
          if (url !== undefined && PULL_REQUEST_URL.test(url)) return null;
          const parsed = issueDetailSchema.safeParse(body);
          if (!parsed.success) return undefined;
          return {
            ...toIssueSummary(parsed.data),
            body: parsed.data.body,
            comments: parsed.data.comments,
          };
        },
      );
    },
  };
}
