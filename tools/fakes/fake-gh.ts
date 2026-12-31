/**
 * PATH の先頭に置く、偽の gh。GitHub には出ない。`bun preview` と e2e が使う。
 *
 * `fakes.ts` が書き出すシェルの包みから、`bun fake-gh.ts <置き場> <origin の置き場> <git の包み> <gh の引数>` で動く。
 * 置き場には、PR の番号の数(`counter`)と、PR の状態(`pr-<番号>` の中身が `MERGED`、`CLOSED`、`CONFLICTING` のどれか)を置く。
 * `CONFLICTING` の PR は、開いたまま、既定のブランチと衝突しているものとして答える。ほかの中身は、開いていて衝突していない。
 * `pr close <番号>` は、`pr-<番号>` に `CLOSED` を書く。
 * PR を作るときは、本物の GitHub と同じく、origin の bare リポジトリに `refs/pull/<番号>/head` を `--head` のブランチの先で書く。
 * リポジトリの権限、アーカイブ、非公開、CI の設定は、置き場の `repos/<owner>/<name>.json` で変えられる。
 * `api graphql` と `api repos/...` には、origin の置き場にある bare リポジトリ(`<owner>/<name>.git`)だけを、リポジトリとして答える。
 * ブランチの保護(classic なルールと ruleset)も、同じ置き場の `ci` で決める。
 * 既定のブランチのワークフロー(パスと中身)も、同じ置き場の `ci` の `workflows` で決める。
 * PR のコメントを読む2つの問い合わせ(印だけを読む1回目と、ID で本文を読む2回目)も、置き場の `comments-<番号>.json` から答える。
 * PR の作者、コメントの書き手、読み手は、ログインしているユーザーで、作成の時刻は、ファイルの `since` にそろえる。
 * 更新の時刻は、`since` から、サーバーが「しばらく編集されていない」と見なす時間と余裕を引いた時刻にする。本番の決まりを待たずに、すぐ受け取れるようにするため。
 * 更新の時刻は、1回目と2回目の問い合わせで同じにする。2回目で違うと、サーバーは、間に編集されたものとして飛ばす。
 * コメントは、送ったレビューの行コメントと、会話のコメントだけを答える。
 * ファクトリーが書いたレビュー(`reviews.jsonl`)の行コメントも、1つずつ、スレッド(`PRRT_PRRC_<レビューの ID>_<位置>`)として答える。
 * ファイルがない PR は、コメントのない PR として答える。PR のブランチの先頭は、`pr create` が覚えたブランチの名前で、origin から引く。
 * PR にレビューを書く呼び出し(`gh-reviews.ts`)も答える。差分(`pulls/<番号>/files`)は、置き場の PR の `files` にあるファイルを、80行の追加として返す。
 * 取り込み先のブランチとの比較(`compare/<ブランチ>...<sha>`)も、同じファイルを同じ形で返す。引けるのは、PR の今の先頭に一致する `sha` だけで、知らない `sha` は HTTP 404 で答える。
 * レビューの作成(`POST pulls/<番号>/reviews`)は、置き場の `reviews.jsonl` に1行足し、送った(`event` がある)か、下書きかを答える。
 * 作ったレビューは、ログインしているユーザーのレビューとして、読み戻す問い合わせにも出る。ログイン名は、先に別の問い合わせで答える。
 * 置き場の PR の `pendingReview` が真なら、未送信のレビューが既にあるものとして答える。`"factory"` なら、その下書きは、ファクトリーの印を持つ。
 * 置き場の PR の `discardsDrafts` が真なら、ファクトリーが書いた下書きは、利用者が捨てたものとして、読み戻す問い合わせに出さない。
 * コミットステータスの作成(`POST statuses/<sha>`)は、成功した状態の要求だけを受ける。
 * ファクトリーが GitHub に書く変更(スレッドへの返信、会話へのコメント、Issue を閉じる)は、標準入力の JSON(`api graphql --input -`)で受ける。
 * GitHub には何も書かず、書くはずだった本文を、置き場の `posted.jsonl` に1行ずつ足す。コメントの ID と URL は、置き場の `posted-counter` から振る。
 * 変更の文は、サーバーの `gh-replies.ts` が持つ5つの文と、そのまま同じものだけを受ける。ほかの文は、書き込みなので受けない。
 * 目のリアクションをつける変更は、宛先の ID を、置き場の `reactions.jsonl` に1行ずつ足す。宛先は、どの種類のコメントでもよい。
 * スレッドを解決する変更は、置き場の `resolved-threads.jsonl` に足し、その後の PR の問い合わせで、スレッドが解決済みとして出る。
 * 書き込みの宛先の PR は、スレッドの ID(`PRRT_<コメントの ID>`)か、PR の ID(`PR_<番号>`)から引く。リポジトリは、`pr create` が置き場の `pr-repo-<番号>` に覚える。
 * `repo create --private -- <name>` は、origin の置き場に、空の bare リポジトリ(`<owner>/<name>.git`、既定のブランチは `main`)を作る。
 * owner を省くと、ログインしているユーザーの下に作る。同じ名前があれば、GitHub と同じ文で断る。作ったリポジトリは、非公開で答える。
 * 作った origin に、テンプレートの push が届き、結ぶ問い合わせにも答えられる。URL は標準出力に出す。
 * ラベルを付けた Issue を読む問い合わせ(`gh-issues.ts` の `QUERY`)は、置き場の `issues/<owner>/<name>.json` から答える。
 * Issue のラベルは、問い合わせたラベルとし、ラベルを付けたのは、ログインしているユーザーで、ほかの人の編集も、タイトルの変更もない。
 * 置き場の Issue の `state` が `CLOSED` なら、ラベルを付けた Issue の一覧から外す。Issue の状態を読む問い合わせ(`gh-issues.ts` の `STATE_QUERY`)は、置き場の Issue から答える。置き場にない ID は、null で答える。
 * Issue へのコメント(宛先の ID が `I_` で始まる書き込み)は、置き場の `issue-comments.jsonl` に足す。PR への書き込みの `posted.jsonl` とは分ける。
 * Issue を閉じる書き込みは、置き場の Issue の `state` を `CLOSED` に書き換え、`issue-closures.jsonl` に足す。
 * リポジトリのラベルは、置き場の `labels.jsonl` に、作ったものの `<owner>/<name>` と名前を1行ずつ持つ。なければ、ラベルのないリポジトリとして答える。
 * `label create --repo <owner>/<name> --color <色> --description <説明> -- <名前>` は、`labels.jsonl` に足す。同じ名前があれば、gh と同じ文で断る。
 * サーバーの `infrastructure/gh/` が渡す引数だけをまねる。ほかの呼び出しは、気づけるように標準エラーに出して 2 で終わる。
 */

import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { dirname, join } from "node:path";

import { z } from "zod";

import {
  FACTORY_POST_MARKER,
  INTAKE_QUIET_PERIOD_MS,
} from "@/server/domain/github-comment";
import {
  DEFAULT_ISSUE_LABEL_PREFIX,
  issueLabelName,
} from "@/server/domain/issue-label";
import { reviewMarker } from "@/server/domain/review-post";
import { PROTECTION_RULES_QUERY } from "@/server/infrastructure/gh/gh-ci-exposure";
import {
  CI_CHECKS_QUERY,
  CI_CHECKS_WITHOUT_JOBS_QUERY,
} from "@/server/infrastructure/gh/gh-ci-jobs";
import {
  CONTENT_QUERY,
  HEAD_QUERY,
  META_QUERY,
} from "@/server/infrastructure/gh/gh-comments";
import {
  CHANGE_QUERY,
  COMMENT_BODY_QUERY,
  QUERY as ISSUES_QUERY,
  STATE_QUERY as ISSUE_STATES_QUERY,
} from "@/server/infrastructure/gh/gh-issues";
import {
  DEFAULT_BRANCH_CI_QUERY,
  DEFAULT_BRANCH_HEAD_QUERY,
  queryOf as mergeChecksQueryOf,
} from "@/server/infrastructure/gh/gh-merge-checks";
import { queryOf as pullRequestStateBatchQueryOf } from "@/server/infrastructure/gh/gh-pull-request-states";
import {
  ADD_COMMENT_MUTATION,
  ADD_EYES_MUTATION,
  CLOSE_ISSUE_MUTATION,
  HIDE_REVIEW_MUTATION,
  REPLY_TO_THREAD_MUTATION,
  RESOLVE_THREAD_MUTATION,
} from "@/server/infrastructure/gh/gh-replies";
import {
  LIST_QUERY,
  NAME_QUERY,
  NODE_QUERY,
} from "@/server/infrastructure/gh/gh-repositories";
import {
  HEAD_CHECKS_QUERY,
  HEAD_CHECKS_WITHOUT_JOBS_QUERY,
  QUERY as PULL_REQUESTS_QUERY,
  SNAPSHOT_QUERY,
  STATE_QUERY as PULL_REQUEST_STATES_QUERY,
} from "@/server/infrastructure/gh/gh-review-pull-requests";
import { REPLIES_QUERY } from "@/server/infrastructure/gh/gh-review-replies";
import {
  VIEWER_LOGIN_QUERY,
  VIEWER_REVIEWS_QUERY,
} from "@/server/infrastructure/gh/gh-reviews";
import {
  contentsQuery,
  ENTRIES_QUERY,
} from "@/server/infrastructure/gh/gh-workflow-files";

type GhCall =
  | {
      readonly kind: "graphql";
      readonly query: string;
      readonly variables: Readonly<Record<string, string>>;
    }
  | { readonly kind: "mutation" }
  | { readonly kind: "rest"; readonly path: string }
  | {
      readonly kind: "rest_read";
      readonly path: string;
      readonly fields: Readonly<Record<string, string>>;
      /** `--allow-escape-sequences` が付いているか。 */
      readonly allowsEscapes?: boolean;
    }
  | { readonly kind: "rest_write"; readonly path: string }
  | { readonly kind: "auth_status" }
  | {
      readonly kind: "pr_create";
      readonly repository: string;
      readonly head: string;
    }
  | { readonly kind: "pr_view"; readonly number: number }
  | { readonly kind: "pr_close"; readonly number: number }
  | { readonly kind: "repo_create"; readonly argument: string }
  | {
      readonly kind: "label_create";
      readonly repository: string;
      readonly name: string;
    }
  | { readonly kind: "unsupported" };

const UNSUPPORTED: GhCall = { kind: "unsupported" };

// `-R` の値。なければ undefined。
function repositoryOption(args: readonly string[]): string | undefined {
  const index = args.indexOf("-R");
  return index === -1 ? undefined : args[index + 1];
}

// `--head` の値。なければ undefined。
function headOption(args: readonly string[]): string | undefined {
  const index = args.indexOf("--head");
  return index === -1 ? undefined : args[index + 1];
}

// `api graphql` の後ろの引数を読む。`-f key=value` の `query` を問い合わせの文に、ほかを変数にする。`-f` と `-F` 以外の引数は読み飛ばす。
// `key[]=value` は、`[]` を除いた名前の変数に、値を改行でつないで足す。ノードの ID に改行はないので、読み戻せる。
function parseGraphql(rest: readonly string[]): GhCall {
  let query: string | undefined;
  const variables: Record<string, string> = {};
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] !== "-f" && rest[index] !== "-F") continue;
    index += 1;
    const field = rest[index] ?? "";
    const equals = field.indexOf("=");
    if (equals === -1) return UNSUPPORTED;
    const key = field.slice(0, equals);
    const value = field.slice(equals + 1);
    if (key === "query") query = value;
    else if (key.endsWith("[]")) {
      const name = key.slice(0, -"[]".length);
      variables[name] =
        variables[name] === undefined ? value : `${variables[name]}\n${value}`;
    } else variables[key] = value;
  }
  return query === undefined
    ? UNSUPPORTED
    : { kind: "graphql", query, variables };
}

// `api repos/...` に付けてよい引数。ほかの引数(`-X`、`-f`、`--input` など)は、読み取りでなくなるのでまねない。
const PAGING_FLAGS: ReadonlySet<string> = new Set(["--paginate", "--slurp"]);

// レビューの読み書き(`gh-reviews.ts`)と、ジョブの読み出し。`--method` の後ろを読む。
// 読みは `GET <パス> -f key=value ...`、書きは `POST <パス> --input -`。
function parseMethodCall(args: readonly string[]): GhCall {
  const [method, path, ...rest] = args;
  if (path?.startsWith("repos/") !== true) return UNSUPPORTED;
  if (method === "POST") {
    return rest.join(" ") === "--input -"
      ? { kind: "rest_write", path }
      : UNSUPPORTED;
  }
  if (method !== "GET") return UNSUPPORTED;
  const fields: Record<string, string> = {};
  for (let index = 0; index < rest.length; index += 2) {
    const field = rest[index + 1] ?? "";
    const equals = field.indexOf("=");
    if (rest[index] !== "-f" || equals === -1) return UNSUPPORTED;
    fields[field.slice(0, equals)] = field.slice(equals + 1);
  }
  return { kind: "rest_read", path, fields };
}

// 端末の制御文字を含む答えを許す引数(`--allow-escape-sequences`)の後ろを読む。サーバーが付ける、`--method GET` の読み出しだけをまねる。
function parseEscapesCall(args: readonly string[]): GhCall {
  const [option, ...rest] = args;
  const call = option === "--method" ? parseMethodCall(rest) : UNSUPPORTED;
  return call.kind === "rest_read"
    ? { ...call, allowsEscapes: true }
    : UNSUPPORTED;
}

/**
 * gh の引数を読む。
 *
 * @param args コマンドの名前を除いた引数。
 * @returns まねる呼び出し。`pr create` は `-R` と `--head` の値を、`pr view` は番号を、`api graphql` は問い合わせの文と変数を、
 *   `api repos/...` は `?` から後ろを除いたパスを持つ。`--paginate` と `--slurp` だけは付けてよく、読み飛ばす。
 *   まねない呼び出し(`pr list` など)は `unsupported`。
 */
export function parseGhCall(args: readonly string[]): GhCall {
  const [command, subcommand, first] = args;
  const pair = `${command ?? ""} ${subcommand ?? ""}`;
  // 書き込みは、標準入力に JSON を渡す形だけをまねる(`gh-replies.ts`)。本文は引数に載らない。
  if (
    pair === "api graphql" &&
    args.length === 4 &&
    args[2] === "--input" &&
    args[3] === "-"
  ) {
    return { kind: "mutation" };
  }
  if (pair === "api graphql") return parseGraphql(args.slice(2));
  if (pair === "api --method") return parseMethodCall(args.slice(2));
  if (pair === "api --allow-escape-sequences") {
    return parseEscapesCall(args.slice(2));
  }
  if (
    command === "api" &&
    subcommand?.startsWith("repos/") === true &&
    args.slice(2).every((arg) => PAGING_FLAGS.has(arg))
  ) {
    return { kind: "rest", path: subcommand.replace(/\?.*$/, "") };
  }
  // 非公開のリポジトリを作る。サーバーが渡す形(`gh-repository-creator.ts`)だけをまねる。clone も push もさせない。
  if (
    pair === "repo create" &&
    args.length === 5 &&
    args[2] === "--private" &&
    args[3] === "--" &&
    args[4] !== undefined
  ) {
    return { kind: "repo_create", argument: args[4] };
  }
  // ラベルを作る。サーバーが渡す形(`gh-issues.ts` の `createLabel`)だけをまねる。名前は `--` の後ろに置かれる。
  if (
    pair === "label create" &&
    args.length === 10 &&
    args[2] === "--repo" &&
    args[4] === "--color" &&
    args[6] === "--description" &&
    args[8] === "--" &&
    args[3] !== undefined &&
    args[9] !== undefined
  ) {
    return { kind: "label_create", repository: args[3], name: args[9] };
  }
  if (pair === "auth status") return { kind: "auth_status" };
  if (pair === "pr create") {
    const repository = repositoryOption(args);
    const head = headOption(args);
    return repository === undefined || head === undefined
      ? UNSUPPORTED
      : { kind: "pr_create", repository, head };
  }
  if (pair === "pr view" && first !== undefined && /^\d+$/.test(first)) {
    return { kind: "pr_view", number: Number.parseInt(first, 10) };
  }
  // 閉じるだけ。ブランチを消す `--delete-branch` と、`--comment` は、サーバーが渡さないのでまねない。
  if (pair === "pr close" && first !== undefined && /^\d+$/.test(first)) {
    return { kind: "pr_close", number: Number.parseInt(first, 10) };
  }
  return UNSUPPORTED;
}

// 書き込みの要求。標準入力の JSON で、`gh-replies.ts` が作る形である。
const mutationRequestSchema = z.object({
  query: z.string(),
  variables: z.record(z.string(), z.string()),
});

/** 偽の gh が受けた書き込み。宛先は、スレッドの ID か、PR の ID か、閉じる Issue の ID。 */
export type FakeMutation =
  | {
      readonly kind: "thread_reply";
      readonly thread: string;
      readonly body: string;
    }
  | {
      readonly kind: "add_comment";
      readonly subject: string;
      readonly body: string;
    }
  | { readonly kind: "close_issue"; readonly issue: string }
  | { readonly kind: "resolve_thread"; readonly thread: string }
  | { readonly kind: "hide_review"; readonly review: string }
  | { readonly kind: "add_eyes"; readonly subject: string };

/**
 * 標準入力の JSON を、書き込みとして読む。
 *
 * @param stdin 標準入力の中身。
 * @returns 書き込み。サーバーが書く6つの変更の文と同じものでなければ、undefined。コメントの本文か宛先がなくても undefined。
 */
export function parseMutation(stdin: string): FakeMutation | undefined {
  let value: unknown;
  try {
    value = JSON.parse(stdin);
  } catch {
    return undefined;
  }
  const parsed = mutationRequestSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const { query, variables } = parsed.data;
  const { body, thread, subject, issue, review } = variables;
  if (query === CLOSE_ISSUE_MUTATION && issue !== undefined) {
    return { kind: "close_issue", issue };
  }
  if (query === RESOLVE_THREAD_MUTATION && thread !== undefined) {
    return { kind: "resolve_thread", thread };
  }
  if (query === HIDE_REVIEW_MUTATION && review !== undefined) {
    return { kind: "hide_review", review };
  }
  if (query === ADD_EYES_MUTATION && subject !== undefined) {
    return { kind: "add_eyes", subject };
  }
  if (body === undefined || body === "") return undefined;
  if (query === REPLY_TO_THREAD_MUTATION && thread !== undefined) {
    return { kind: "thread_reply", thread, body };
  }
  if (query === ADD_COMMENT_MUTATION && subject !== undefined) {
    return { kind: "add_comment", subject, body };
  }
  return undefined;
}

/**
 * 書き込みの宛先の PR の番号を、宛先の ID から引く。
 *
 * PR の ID は `PR_<番号>`。スレッドの ID は `PRRT_<コメントの ID>` で、コメントの置き場のファイルから、PR の番号を引く。
 *
 * @param mutation 受けた書き込み。
 * @param owners PR の番号ごとの、置き場のコメントの ID。
 * @returns PR の番号。引けなければ undefined。
 */
export function mutationTarget(
  mutation: FakeMutation,
  owners: ReadonlyMap<number, readonly string[]>,
): number | undefined {
  // Issue を閉じる書き込みと、リアクションと、レビューを隠す書き込みは、PR を宛先にしない。
  if (
    mutation.kind === "close_issue" ||
    mutation.kind === "add_eyes" ||
    mutation.kind === "hide_review"
  ) {
    return undefined;
  }
  if (mutation.kind === "add_comment") {
    const matched = /^PR_(\d+)$/.exec(mutation.subject);
    return matched === null ? undefined : Number.parseInt(matched[1] ?? "", 10);
  }
  const commentId = mutation.thread.replace(/^PRRT_/, "");
  return [...owners].find(([, ids]) => ids.includes(commentId))?.[0];
}

/**
 * 書き込みへの答えを作る。本物の GitHub が返す形で、ID と URL だけを持つ。
 *
 * @param mutation 受けた書き込み。
 * @param place 書き込み先の PR か Issue(`issue`)のリポジトリと番号。
 * @param databaseId コメントの整数の ID。
 */
export function mutationAnswer(
  mutation: FakeMutation,
  place: {
    readonly repository: string;
    readonly number: number;
    /** 書き込み先が Issue のとき true。省くと PR。 */
    readonly issue?: boolean;
  },
  databaseId: number,
): Answer {
  if (mutation.kind === "close_issue") {
    return json({
      data: { closeIssue: { issue: { id: mutation.issue, state: "CLOSED" } } },
    });
  }
  if (mutation.kind === "add_eyes") {
    return json({
      data: {
        addReaction: {
          reaction: { content: "EYES" },
          subject: { id: mutation.subject },
        },
      },
    });
  }
  if (mutation.kind === "hide_review") {
    return json({
      data: {
        minimizeComment: { minimizedComment: { isMinimized: true } },
      },
    });
  }
  if (mutation.kind === "resolve_thread") {
    return json({
      data: {
        resolveReviewThread: {
          thread: { id: mutation.thread, isResolved: true },
        },
      },
    });
  }
  const base = `https://github.com/${place.repository}/${place.issue === true ? "issues" : "pull"}/${place.number}`;
  if (mutation.kind === "thread_reply") {
    return json({
      data: {
        addPullRequestReviewThreadReply: {
          comment: {
            id: `PRRC_fake_${databaseId}`,
            databaseId,
            url: `${base}#discussion_r${databaseId}`,
          },
        },
      },
    });
  }
  return json({
    data: {
      addComment: {
        commentEdge: {
          node: {
            id: `IC_fake_${databaseId}`,
            databaseId,
            url: `${base}#issuecomment-${databaseId}`,
          },
        },
      },
    },
  });
}

/**
 * `repo create` の引数から、作るリポジトリの `owner/name` を決める。
 *
 * gh と同じく、owner を省くと、ログインしているユーザーの下に作る。
 *
 * @param argument `name` か `owner/name`。
 */
export function createdRepositoryName(argument: string): string {
  return argument.includes("/") ? argument : `${VIEWER_LOGIN}/${argument}`;
}

/**
 * `repo create` への答えを作る。
 *
 * 作れたら、gh が端末でないときと同じく、リポジトリの URL を標準出力に出す。
 * 同じ名前があれば、GitHub が GraphQL の誤りとして返す文で断る。
 *
 * @param fullName 作る `owner/name`。
 * @param taken 同じ名前のリポジトリが、もうあるか。
 */
export function repositoryCreateAnswer(
  fullName: string,
  taken: boolean,
): Answer {
  return taken
    ? {
        exitCode: 1,
        stdout: "",
        stderr:
          "GraphQL: Name already exists on this account (createRepository)\n",
      }
    : { exitCode: 0, stdout: `https://github.com/${fullName}\n`, stderr: "" };
}

/**
 * PR の URL を作る。`gh-pull-requests.ts` が標準出力から読む形。
 *
 * @param repository `owner/name`。
 * @param number PR の番号。
 */
export function pullRequestUrl(repository: string, number: number): string {
  return `https://github.com/${repository}/pull/${number}`;
}

/**
 * 置き場の `pr-<番号>` に書く、マージした PR の語。語ごとに、マージのコミットのチェックの結果が決まる。
 *
 * - `MERGED`: チェックが通った(`MERGE_COMMIT_SHA`)
 * - `MERGED_FAILED`: チェックが失敗した(`MERGE_COMMIT_SHA_FAILED`)
 * - `MERGED_PENDING`: チェックがまだ終わらない(`MERGE_COMMIT_SHA_PENDING`)
 * - `MERGED_CANCELLED`: チェックが取り消された(`MERGE_COMMIT_SHA_CANCELLED`)
 */
const MERGED_WORDS = [
  "MERGED",
  "MERGED_FAILED",
  "MERGED_PENDING",
  "MERGED_CANCELLED",
];

/**
 * 置き場の `pr-<番号>` の中身から、PR の状態を読む。
 *
 * @param saved 置き場の `pr-<番号>` の中身。なければ undefined。
 * @returns `MERGED` 系の語(`MERGED_WORDS`)が書かれていれば `MERGED`、`CLOSED` ならその状態、ほかは `OPEN`。
 *   `CONFLICTING` も、開いている PR なので `OPEN` になる。
 */
export function pullRequestStateOf(
  saved: string | undefined,
): "OPEN" | "MERGED" | "CLOSED" {
  const word = saved?.trim();
  if (word !== undefined && MERGED_WORDS.includes(word)) return "MERGED";
  return word === "CLOSED" ? word : "OPEN";
}

/** 偽の gh が、チェックが通った PR のマージのコミットとして答える SHA。 */
export const MERGE_COMMIT_SHA = "c".repeat(40);

/** 偽の gh が、チェックが失敗した PR のマージのコミットとして答える SHA。 */
export const MERGE_COMMIT_SHA_FAILED = "d".repeat(40);

/** 偽の gh が、チェックがまだ終わらない PR のマージのコミットとして答える SHA。 */
export const MERGE_COMMIT_SHA_PENDING = "e".repeat(40);

/** 偽の gh が、チェックが取り消された PR のマージのコミットとして答える SHA。 */
export const MERGE_COMMIT_SHA_CANCELLED = "9".repeat(40);

// マージの語ごとの、マージのコミット。
function mergeCommitOf(word: string | undefined): string {
  switch (word?.trim()) {
    case "MERGED_FAILED":
      return MERGE_COMMIT_SHA_FAILED;
    case "MERGED_PENDING":
      return MERGE_COMMIT_SHA_PENDING;
    case "MERGED_CANCELLED":
      return MERGE_COMMIT_SHA_CANCELLED;
    default:
      return MERGE_COMMIT_SHA;
  }
}

/**
 * `gh pr view --json state,mergeable,baseRefName,headRefOid,reviewDecision,autoMergeRequest,mergeCommit` の出力を作る。
 *
 * @param saved 置き場の `pr-<番号>` の中身。なければ undefined。
 * @returns マージした PR は、状態と、マージのコミット(`mergeCommit`)を答える。コミットは、書かれた語で決まる(`MERGED_WORDS`)。
 *   マージの後の監視が、このコミットのチェックを読む(`mergeChecksAnswer`)。
 *   閉じた PR は、状態だけを答える。
 *   開いた PR は、`CONFLICTING` が書かれていれば衝突(`CONFLICTING`)、ほかは衝突していない(`MERGEABLE`)ものとして答える。
 *   取り込み先は、いつも `main`(偽のリポジトリの既定のブランチ)である。
 *   先頭のコミット(`headRefOid`)は答えない。サーバーは null として読み、ファクトリーが push したコミットとは確かめられないものとして扱う。
 *   そのため、衝突の解消は、自動では並ばない。
 *   承認の判定(`reviewDecision`)は、レビューがまだないときの空の文字列で、自動マージ(`autoMergeRequest`)は、設定がないときの null で答える。
 */
export function stateJson(saved: string | undefined): string {
  const state = pullRequestStateOf(saved);
  if (state === "MERGED") {
    return JSON.stringify({
      state,
      mergeCommit: { oid: mergeCommitOf(saved) },
    });
  }
  if (state !== "OPEN") return JSON.stringify({ state });
  return JSON.stringify({
    state,
    mergeable: saved?.trim() === "CONFLICTING" ? "CONFLICTING" : "MERGEABLE",
    baseRefName: "main",
    reviewDecision: "",
    autoMergeRequest: null,
  });
}

// 別名を並べる問い合わせの、並べた数。変数の宣言(`$<prefix><添字>: <型>`)を数える。
function aliasCountOf(query: string, declaration: RegExp): number {
  return query.match(declaration)?.length ?? 0;
}

/**
 * PR の状態を、番号を並べてまとめて読む問い合わせか。
 * `gh-pull-request-states.ts` の `queryOf` が、番号の数だけ並べて作る文と、完全に同じものを指す。
 */
export function isPullRequestStateBatchQuery(query: string): boolean {
  return (
    query === pullRequestStateBatchQueryOf(aliasCountOf(query, /\$n\d+: Int!/g))
  );
}

// `gh pr view` の JSON を、GraphQL の `PullRequest` の形にする。
// `gh pr view` は、レビューが要らないか、まだないときの `reviewDecision` を空の文字列で出すが、GraphQL は null で返す。
// サーバーの読み手が、null を空の文字列にそろえる道(`likeGhJson`)も、テストで通すため。
function graphqlPullRequest(viewed: Record<string, unknown>) {
  return viewed.reviewDecision === ""
    ? { ...viewed, reviewDecision: null }
    : viewed;
}

/**
 * PR の状態をまとめて読む問い合わせ(`gh-pull-request-states.ts`)の答えを作る。
 *
 * 1つ1つの答えは、`gh pr view` と同じ(`stateJson`)にする。ただし、`reviewDecision` の空の文字列は、GraphQL と同じ null にする。別名は `p<添字>`、変数は `n<添字>` である。
 *
 * @param call 読んだ `api graphql` の呼び出し。
 * @param saved PR の番号ごとの、置き場の `pr-<番号>` の中身。ない番号は、書かれていないものとして答える。
 * @returns リポジトリの下に、別名ごとの PR の状態を並べた答え。
 */
export function pullRequestStateBatchAnswer(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
  saved: Readonly<Record<string, string | undefined>>,
): Answer {
  const pulls = Object.entries(call.variables)
    .filter(([key]) => /^n\d+$/.test(key))
    .map(([key, number]) => [
      `p${key.slice(1)}`,
      graphqlPullRequest(JSON.parse(stateJson(saved[number]))),
    ]);
  return json({ data: { repository: Object.fromEntries(pulls) } });
}

/** 偽の gh がログインしているとして答える、ユーザーの名前。ほかの owner は、メンバーの組織として答える。 */
export const VIEWER_LOGIN = "kumo-labs";

// 偽の gh が答える、ruleset の1つ。`include` は対象の名前の形(`refs/heads/main` など)。
type FakeRuleset = {
  readonly include: readonly string[];
  readonly enforcement: "active" | "evaluate" | "disabled";
  readonly target: "branch" | "tag" | "push";
};

// 偽の gh が答える、既定のブランチのワークフローの1つ。`path` はリポジトリの直下からのパス。
type FakeWorkflow = { readonly path: string; readonly content: string };

// 偽の gh が答える、リポジトリの CI の設定。
// Environment は、`protectedBranches` が真なら保護したブランチだけに絞り、ほかは絞らないものとして答える。組織の secrets は、いつも空にする。
// `workflows` は既定のブランチのワークフロー。`.github/workflows/` の直下のものだけを、フォルダの項目として答える。
// `protectionRules` は、classic なブランチの保護のルールの名前の形。ruleset の ID は、並びの順に 1 から振る。
export type FakeCi = {
  readonly actionsEnabled: boolean;
  readonly secrets: readonly string[];
  readonly environments: readonly {
    readonly name: string;
    readonly secrets: readonly string[];
    readonly protectedBranches?: boolean;
  }[];
  readonly tokenWrite: boolean;
  readonly protectionRules: readonly string[];
  readonly rulesets: readonly FakeRuleset[];
  readonly workflows: readonly FakeWorkflow[];
};

/**
 * 置き場に CI の設定がないときの答え。
 *
 * Actions は有効、secrets と Environment はなし、`GITHUB_TOKEN` は read(安全)。classic なルールと ruleset もなし。ワークフローもなし。
 */
export const SAFE_CI: FakeCi = {
  actionsEnabled: true,
  secrets: [],
  environments: [],
  tokenWrite: false,
  protectionRules: [],
  rulesets: [],
  workflows: [],
};

/** 偽の gh が答える、1つのリポジトリ。 */
export type FakeRepository = {
  readonly fullName: string;
  readonly viewerPermission: string;
  readonly isArchived: boolean;
  readonly isPrivate: boolean;
  readonly ci: FakeCi;
};

/**
 * リポジトリの、偽のノードの ID を作る。名前から決まるので、見本はこの関数で ID を知れる。
 *
 * @param fullName `owner/name`。
 * @returns `R_` に、名前の base64url を続けたもの。
 */
export function fakeNodeId(fullName: string): string {
  return `R_${Buffer.from(fullName).toString("base64url")}`;
}

/**
 * ワークフローの中身の、偽のオブジェクトの ID を作る。パスから決まる。サーバーが40桁の16進かを確かめるので、その形にする。
 *
 * @param path リポジトリの直下からのパス。
 * @returns パスの SHA-1 の16進40桁。
 */
export function fakeBlobId(path: string): string {
  return new Bun.CryptoHasher("sha1").update(path).digest("hex");
}

const WORKFLOW_FOLDER = ".github/workflows/";

// ワークフローのフォルダの、直下の項目。GitHub の GraphQL の木の項目の形にする。mode は10進(100644 は 33188)。
function workflowEntries(workflows: readonly FakeWorkflow[]) {
  return workflows
    .filter(
      (workflow) =>
        workflow.path.startsWith(WORKFLOW_FOLDER) &&
        !workflow.path.slice(WORKFLOW_FOLDER.length).includes("/"),
    )
    .map((workflow) => ({
      name: workflow.path.slice(WORKFLOW_FOLDER.length),
      type: "blob",
      mode: 33188,
      object: {
        oid: fakeBlobId(workflow.path),
        byteSize: Buffer.byteLength(workflow.content),
        isBinary: false,
      },
    }));
}

/**
 * リポジトリの権限、アーカイブ、非公開を書き換えるファイルの場所。
 *
 * @param stateDir 偽の gh の置き場。
 * @param fullName `owner/name`。
 * @returns `<置き場>/repos/<owner>/<name>.json`。
 */
export function repositoryOverridePath(
  stateDir: string,
  fullName: string,
): string {
  return join(stateDir, "repos", `${fullName}.json`);
}

// GitHub の GraphQL が返すリポジトリの形。`infrastructure/gh/gh-repositories.ts` が読む項目だけを持つ。
function repositoryNode(repository: FakeRepository) {
  const owner = repository.fullName.slice(0, repository.fullName.indexOf("/"));
  return {
    id: fakeNodeId(repository.fullName),
    nameWithOwner: repository.fullName,
    isPrivate: repository.isPrivate,
    isArchived: repository.isArchived,
    viewerPermission: repository.viewerPermission,
    owner:
      owner === VIEWER_LOGIN
        ? { __typename: "User", login: owner }
        : { __typename: "Organization", login: owner, viewerIsAMember: true },
  };
}

type Answer = {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
};

// 見つからないときの gh の答え。gh は 1 で終わり、本文を標準出力に、文を標準エラーに出す。
function notFound(field: "node" | "repository", message: string): Answer {
  return {
    exitCode: 1,
    stdout: JSON.stringify({
      data: { viewer: { login: VIEWER_LOGIN }, [field]: null },
      errors: [{ type: "NOT_FOUND", path: [field], message }],
    }),
    stderr: `gh: ${message}\n`,
  };
}

function found(
  field: "node" | "repository",
  repository: FakeRepository,
): Answer {
  return {
    exitCode: 0,
    stdout: JSON.stringify({
      data: {
        viewer: { login: VIEWER_LOGIN },
        [field]: repositoryNode(repository),
      },
    }),
    stderr: "",
  };
}

// 名前で引く問い合わせの、引いた名前とリポジトリ。名前は、大文字と小文字を区別せずに引く。
function findByName(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
  repositories: readonly FakeRepository[],
): { readonly wanted: string; readonly hit: FakeRepository | undefined } {
  const wanted = `${call.variables.owner ?? ""}/${call.variables.name ?? ""}`;
  return {
    wanted,
    hit: repositories.find(
      (repository) =>
        repository.fullName.toLowerCase() === wanted.toLowerCase(),
    ),
  };
}

/**
 * `gh api graphql` の答えを作る。一覧、ID で引く、名前で引く、ブランチの保護のルール、ワークフローのフォルダの項目、ワークフローの中身の6つの問い合わせをまねる。
 *
 * 一覧は、すべてのリポジトリを1ページで返す。次のページはない。名前は、大文字と小文字を区別せずに引く。
 * ブランチの保護のルールは、名前で引いたリポジトリの、すべてのルールを1回で返す。
 *
 * @param call 読んだ `api graphql` の呼び出し。
 * @param repositories 答えるリポジトリ。
 * @returns gh の終了コード、標準出力、標準エラー。知らない問い合わせは 2 で終わる。
 */
export function graphqlAnswer(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
  repositories: readonly FakeRepository[],
): Answer {
  if (call.query === LIST_QUERY) {
    const page = {
      data: {
        viewer: {
          login: VIEWER_LOGIN,
          repositories: {
            nodes: repositories.map(repositoryNode),
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        },
      },
    };
    return { exitCode: 0, stdout: JSON.stringify(page), stderr: "" };
  }
  if (call.query === NODE_QUERY) {
    const id = call.variables.id ?? "";
    const hit = repositories.find(
      (repository) => fakeNodeId(repository.fullName) === id,
    );
    return hit === undefined
      ? notFound(
          "node",
          `Could not resolve to a node with the global id of '${id}'`,
        )
      : found("node", hit);
  }
  if (call.query === ENTRIES_QUERY) {
    const { wanted, hit } = findByName(call, repositories);
    if (hit === undefined) {
      return notFound(
        "repository",
        `Could not resolve to a Repository with the name '${wanted}'.`,
      );
    }
    const entries = workflowEntries(hit.ci.workflows);
    return json({
      data: {
        repository: {
          object: entries.length === 0 ? null : { entries },
        },
      },
    });
  }
  if (
    call.query ===
    contentsQuery(aliasCountOf(call.query, /\$o\d+: GitObjectID!/g))
  ) {
    const { wanted, hit } = findByName(call, repositories);
    if (hit === undefined) {
      return notFound(
        "repository",
        `Could not resolve to a Repository with the name '${wanted}'.`,
      );
    }
    const blobs = Object.entries(call.variables)
      .filter(([key]) => /^o\d+$/.test(key))
      .map(([key, oid]) => {
        const workflow = hit.ci.workflows.find(
          (candidate) => fakeBlobId(candidate.path) === oid,
        );
        return [
          `f${key.slice(1)}`,
          workflow === undefined
            ? null
            : { text: workflow.content, isTruncated: false },
        ];
      });
    return json({ data: { repository: Object.fromEntries(blobs) } });
  }
  if (call.query === PROTECTION_RULES_QUERY) {
    const { wanted, hit } = findByName(call, repositories);
    if (hit === undefined) {
      return notFound(
        "repository",
        `Could not resolve to a Repository with the name '${wanted}'.`,
      );
    }
    const rules = hit.ci.protectionRules;
    return json({
      data: {
        repository: {
          branchProtectionRules: {
            totalCount: rules.length,
            nodes: rules.map((pattern) => ({ pattern })),
          },
        },
      },
    });
  }
  if (call.query === NAME_QUERY) {
    const { wanted, hit } = findByName(call, repositories);
    return hit === undefined
      ? notFound(
          "repository",
          `Could not resolve to a Repository with the name '${wanted}'.`,
        )
      : found("repository", hit);
  }
  return unsupported(call.query);
}

// 知らない問い合わせへの答え。gh は 2 で終わる。
function unsupported(query: string): Answer {
  return {
    exitCode: 2,
    stdout: "",
    stderr: `fake gh: unsupported query: ${query}\n`,
  };
}

// 見つからないときの gh の答え。gh は 1 で終わり、本文を標準出力に、文を標準エラーに出す。
const REST_NOT_FOUND: Answer = {
  exitCode: 1,
  stdout: JSON.stringify({ message: "Not Found", status: "404" }),
  stderr: "gh: Not Found (HTTP 404)\n",
};

function json(value: unknown): Answer {
  return { exitCode: 0, stdout: JSON.stringify(value), stderr: "" };
}

// secrets の一覧の、`--slurp` の形(ページの配列)。ページは1つにまとめる。
function secretPages(names: readonly string[]): unknown {
  return [
    { total_count: names.length, secrets: names.map((name) => ({ name })) },
  ];
}

// 保護したブランチだけに絞った Environment の、使えるブランチの絞り方。
const PROTECTED_BRANCHES_POLICY = {
  protected_branches: true,
  custom_branch_policies: false,
};

// ruleset の一覧の1件の形。中身の答えも、この形に条件を足す。
function rulesetSummary(ruleset: FakeRuleset, id: number) {
  return {
    id,
    name: `ruleset-${id}`,
    target: ruleset.target,
    enforcement: ruleset.enforcement,
  };
}

// 答える CI のパス(`repos/<owner>/<name>` より後ろ)の種類。環境の名前は、URL の符号化を戻した値。
type RestRoute =
  | { readonly kind: "owner" }
  | { readonly kind: "actions" }
  | { readonly kind: "workflow" }
  | { readonly kind: "secrets" }
  | { readonly kind: "organization_secrets" }
  | { readonly kind: "environments" }
  | { readonly kind: "environment_secrets"; readonly name: string }
  | { readonly kind: "rulesets" }
  | { readonly kind: "ruleset"; readonly id: number };

const STATIC_ROUTES: Readonly<Record<string, RestRoute>> = {
  "": { kind: "owner" },
  "/actions/permissions": { kind: "actions" },
  "/actions/permissions/workflow": { kind: "workflow" },
  "/actions/secrets": { kind: "secrets" },
  "/actions/organization-secrets": { kind: "organization_secrets" },
  "/environments": { kind: "environments" },
  "/rulesets": { kind: "rulesets" },
};

// リポジトリより後ろのパスを、答える種類に読む。リポジトリの有無には依らない。知らないパスは undefined。
function restRoute(rest: string): RestRoute | undefined {
  const fixed = STATIC_ROUTES[rest];
  if (fixed !== undefined) return fixed;
  const ruleset = /^\/rulesets\/(\d+)$/.exec(rest);
  if (ruleset !== null) {
    return { kind: "ruleset", id: Number.parseInt(ruleset[1] ?? "", 10) };
  }
  const environment = /^\/environments\/([^/]+)\/secrets$/.exec(rest);
  if (environment === null) return undefined;
  try {
    return {
      kind: "environment_secrets",
      name: decodeURIComponent(environment[1] ?? ""),
    };
  } catch {
    return undefined;
  }
}

/**
 * `gh api repos/...` の答えを作る。`infrastructure/gh/gh-ci-exposure.ts` が問い合わせるパスだけをまねる。
 *
 * 一覧は1ページにまとめ、`--slurp` の形で返す。リポジトリの名前は、大文字と小文字を区別せずに引く。
 * パスの種類は、リポジトリを引く前に見る。知らないパスは、リポジトリがなくても 2 で終わる。
 * 組織の secrets は、組織のリポジトリにだけ答える。ユーザーのリポジトリには、サーバーが問い合わせないので 2 で終わる。
 *
 * @param path `?` から後ろを除いた REST のパス。
 * @param repositories 答えるリポジトリ。
 * @returns gh の終了コード、標準出力、標準エラー。知るパスでリポジトリがなければ HTTP 404 で終わる。
 */
export function restAnswer(
  path: string,
  repositories: readonly FakeRepository[],
): Answer {
  const unsupported: Answer = {
    exitCode: 2,
    stdout: "",
    stderr: `fake gh: unsupported path: ${path}\n`,
  };
  const match = /^repos\/([^/]+\/[^/]+)(.*)$/.exec(path);
  if (match === null) return unsupported;
  const route = restRoute(match[2] ?? "");
  if (route === undefined) return unsupported;
  const wanted = (match[1] ?? "").toLowerCase();
  const hit = repositories.find(
    (repository) => repository.fullName.toLowerCase() === wanted,
  );
  if (hit === undefined) return REST_NOT_FOUND;
  const { ci } = hit;
  const owner = hit.fullName.slice(0, hit.fullName.indexOf("/"));
  const ownerType = owner === VIEWER_LOGIN ? "User" : "Organization";
  switch (route.kind) {
    case "owner":
      return json({
        full_name: hit.fullName,
        owner: { login: owner, type: ownerType },
      });
    case "actions":
      return json({ enabled: ci.actionsEnabled });
    case "workflow":
      return json({
        default_workflow_permissions: ci.tokenWrite ? "write" : "read",
        can_approve_pull_request_reviews: false,
      });
    case "secrets":
      return json(secretPages(ci.secrets));
    case "organization_secrets":
      return ownerType === "User" ? unsupported : json(secretPages([]));
    case "environments":
      return json([
        {
          total_count: ci.environments.length,
          environments: ci.environments.map((environment) => ({
            name: environment.name,
            deployment_branch_policy:
              environment.protectedBranches === true
                ? PROTECTED_BRANCHES_POLICY
                : null,
          })),
        },
      ]);
    case "environment_secrets": {
      const environment = ci.environments.find(
        (candidate) => candidate.name === route.name,
      );
      return environment === undefined
        ? REST_NOT_FOUND
        : json(secretPages(environment.secrets));
    }
    case "rulesets":
      return json([
        ci.rulesets.map((ruleset, index) => rulesetSummary(ruleset, index + 1)),
      ]);
    case "ruleset": {
      const ruleset = ci.rulesets[route.id - 1];
      return ruleset === undefined
        ? REST_NOT_FOUND
        : json({
            ...rulesetSummary(ruleset, route.id),
            conditions: {
              ref_name: { include: ruleset.include, exclude: [] },
            },
          });
    }
  }
}

/**
 * 偽の gh が、PR の作者とコメントの書き手として答える、ログインしているユーザーの ID。読み手(viewer)も同じ。
 *
 * サーバーは、ログインしているユーザー本人のコメントだけを受け取る。
 */
export const VIEWER_USER_ID = "U_viewer";

// 置き場のラベルの1行の形。`<owner>/<name>` と名前を、縦棒でつなぐ。リポジトリの名前に縦棒はない。
function labelLine(repository: string, name: string): string {
  return `${repository.toLowerCase()}|${name.toLowerCase()}`;
}

/**
 * ラベルを作ったことを覚えるファイルの場所。
 *
 * @param stateDir 偽の gh の置き場。
 * @returns `<置き場>/labels.jsonl`。
 */
export function labelsPath(stateDir: string): string {
  return join(stateDir, "labels.jsonl");
}

/**
 * ラベルがリポジトリにあるかを、置き場のファイルの中身から答える。大文字と小文字は区別しない(GitHub と同じ)。
 *
 * @param saved `labels.jsonl` の中身。なければ undefined。
 */
export function hasLabel(
  saved: string | undefined,
  repository: string,
  name: string,
): boolean {
  return (saved ?? "").split("\n").includes(labelLine(repository, name));
}

/**
 * `label create` への答えを作る。
 *
 * @param exists 同じ名前のラベルが、もうあるか。あれば、gh と同じ文で断る。
 * @param repository 作る先の `owner/name`。
 * @param name ラベルの名前。
 */
export function labelCreateAnswer(
  exists: boolean,
  repository: string,
  name: string,
): Answer {
  return exists
    ? {
        exitCode: 1,
        stdout: "",
        stderr: `label with name "${name}" already exists; use \`--force\` to update its color and description\n`,
      }
    : {
        exitCode: 0,
        stdout: `✓ Label "${name}" created in ${repository}\n`,
        stderr: "",
      };
}

/**
 * 置き場に足す、ラベルの1行。
 *
 * @param repository 作る先の `owner/name`。
 * @param name ラベルの名前。
 */
export function labelRecord(repository: string, name: string): string {
  return `${labelLine(repository, name)}\n`;
}

// 足した後の、本文の編集とコメント。`lastEditedAt` を省くと、本文は編集していない。
// コメントの書き手は、`viewer`(ログインしているユーザー)か、`other`(ほかの人)である。
const fakeIssueChangesSchema = z.strictObject({
  lastEditedAt: z.iso.datetime().optional(),
  comments: z.array(
    z.strictObject({
      id: z.string(),
      createdAt: z.iso.datetime(),
      author: z.enum(["viewer", "other"]),
      body: z.string(),
    }),
  ),
});

/** 置き場の Issue の、足した後の変化。 */
export type FakeIssueChanges = z.infer<typeof fakeIssueChangesSchema>;

// 置き場の Issue の1件。ラベルを付けた時刻を持つ。付けたのはログインしているユーザーで、タイトルの変更はない。
// `state` を省くと、開いている。`CLOSED` にすると、ラベルを付けた Issue の一覧から外れ、状態の問い合わせが `CLOSED` と答える。
// `changes` を省くと、足した後に、本文の編集もコメントもない。
// ラベルを付けた Issue の一覧の本文は、`changes` があっても、足したときの文のままにする。足した後の変化は、別の問い合わせ(`isIssueChangesQuery`)だけが答える。
const fakeIssueSchema = z.strictObject({
  id: z.string(),
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string(),
  labeledAt: z.iso.datetime(),
  state: z.enum(["OPEN", "CLOSED"]).optional(),
  changes: fakeIssueChangesSchema.optional(),
});

// リポジトリごとの、ラベルを付けた Issue の置き場のファイル。
const fakeIssuesFileSchema = z.strictObject({
  issues: z.array(fakeIssueSchema),
});

/** リポジトリごとの、偽の Issue の置き場のファイルの中身。 */
export type FakeIssuesFile = z.infer<typeof fakeIssuesFileSchema>;

/**
 * リポジトリの Issue を置くファイルの場所。ファイルがなければ、Issue のないリポジトリとして答える。
 *
 * @param stateDir 偽の gh の置き場。
 * @param fullName `owner/name`。
 * @returns `<置き場>/issues/<owner>/<name>.json`。
 */
export function issuesPath(stateDir: string, fullName: string): string {
  return join(stateDir, "issues", `${fullName}.json`);
}

/**
 * 偽の Issue の置き場のファイルを、読めるかたちに直す。
 *
 * @param saved ファイルの中身。
 * @throws 形が違えば、zod の例外。書き間違えを、空の答えに黙って戻さないため。
 */
export function parseIssuesFile(saved: string): FakeIssuesFile {
  return fakeIssuesFileSchema.parse(JSON.parse(saved));
}

/** ラベルを付けた Issue を読む問い合わせか。`gh-issues.ts` の `QUERY` と、完全に同じものを指す。 */
export function isIssuesQuery(query: string): boolean {
  return query === ISSUES_QUERY;
}

/**
 * ラベルを付けた Issue を読む問い合わせ(`gh-issues.ts` の `QUERY`)の答えを作る。
 *
 * Issue は1ページで返す。ラベルは、問い合わせたラベルが付いたものとし、ラベルを付けたのは、ログインしているユーザーにする。
 * リポジトリは、置き場にあるものを、大文字と小文字を区別せずに引く。なければ、読めないリポジトリ(null)として答える。
 *
 * @param call 読んだ `api graphql` の呼び出し。
 * @param repositories 答えるリポジトリ。
 * @param file リポジトリの Issue の置き場のファイル。なければ undefined。
 * @param labelExists リポジトリに、問い合わせたラベルがあるか。
 */
export function issuesAnswer(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
  repositories: readonly FakeRepository[],
  file: FakeIssuesFile | undefined,
  labelExists: boolean,
): Answer {
  const { wanted, hit } = findByName(call, repositories);
  if (hit === undefined) {
    // 読み手の ID は、リポジトリが引けなくても返る。
    const message = `Could not resolve to a Repository with the name '${wanted}'.`;
    return {
      exitCode: 1,
      stdout: JSON.stringify({
        data: {
          viewer: { id: VIEWER_USER_ID },
          repository: null,
        },
        errors: [{ type: "NOT_FOUND", path: ["repository"], message }],
      }),
      stderr: `gh: ${message}\n`,
    };
  }
  const label = call.variables.label ?? "";
  const actor = { __typename: "User", id: VIEWER_USER_ID };
  return json({
    data: {
      viewer: { id: VIEWER_USER_ID },
      repository: {
        id: fakeNodeId(hit.fullName),
        nameWithOwner: hit.fullName,
        label: labelExists ? { id: `L_${label}` } : null,
        issues: {
          pageInfo: LAST_PAGE,
          // 開いている Issue だけを返す。本物の問い合わせが `states: OPEN` で引くのと同じである。
          nodes: (file?.issues ?? [])
            .filter((issue) => issue.state !== "CLOSED")
            .map((issue) => ({
              id: issue.id,
              number: issue.number,
              url: `https://github.com/${hit.fullName}/issues/${issue.number}`,
              title: issue.title,
              body: issue.body,
              bodyHTML: `<p dir="auto">${Bun.escapeHTML(issue.body)}</p>`,
              // 見本の Issue は、ログインしているユーザーが書いて、一度も編集していない。ラベルも、付けた時刻から変えていない。
              author: actor,
              lastEditedAt: null,
              editor: null,
              labels: { nodes: [{ name: label }] },
              timelineItems: {
                pageInfo: { hasPreviousPage: false },
                nodes: [
                  {
                    __typename: "LabeledEvent",
                    createdAt: issue.labeledAt,
                    label: { name: label, updatedAt: issue.labeledAt },
                    actor,
                  },
                ],
              },
              userContentEdits: { totalCount: 0, nodes: [] },
            })),
        },
      },
    },
  });
}

/** Issue の状態を読む問い合わせか。`gh-issues.ts` の `STATE_QUERY` と、完全に同じものを指す。 */
export function isIssueStatesQuery(query: string): boolean {
  return query === ISSUE_STATES_QUERY;
}

/** 置き場から読んだ、Issue の見分けと状態。 */
export type FakeIssueEntry = {
  readonly id: string;
  readonly repository: string;
  readonly number: number;
  readonly state: "OPEN" | "CLOSED";
  readonly changes?: FakeIssueChanges | undefined;
};

/**
 * Issue の状態を読む問い合わせ(`gh-issues.ts` の `STATE_QUERY`)の答えを作る。
 *
 * 置き場にない ID は、本物の GitHub が引けないときと同じく、null で答える。
 *
 * @param ids 問い合わせた Issue の ID。
 * @param entries 置き場にある Issue。
 */
export function issueStatesAnswer(
  ids: readonly string[],
  entries: readonly FakeIssueEntry[],
): Answer {
  return json({
    data: {
      nodes: ids.map((id) => {
        const hit = entries.find((entry) => entry.id === id);
        return hit === undefined
          ? null
          : { __typename: "Issue", id: hit.id, state: hit.state };
      }),
    },
  });
}

/** マージのコミットのチェックの状態を読む問い合わせか。`gh-merge-checks.ts` の `queryOf` が、コミットの数だけ並べて作る文と、完全に同じものを指す。 */
export function isMergeChecksQuery(query: string): boolean {
  return (
    query === mergeChecksQueryOf(aliasCountOf(query, /\$o\d+: GitObjectID!/g))
  );
}

/**
 * マージのコミットのチェックの状態の問い合わせに答える。
 *
 * マージのコミットは、SHA ごとに答えを変える。通ったもの(`MERGE_COMMIT_SHA`)は成功(`SUCCESS`)、
 * 失敗したもの(`MERGE_COMMIT_SHA_FAILED`)は失敗(`FAILURE`)、終わらないもの(`MERGE_COMMIT_SHA_PENDING`)は待ち(`PENDING`)で答える。
 * 取り消されたもの(`MERGE_COMMIT_SHA_CANCELLED`)は、本物の GitHub と同じく、集まりは失敗(`FAILURE`)で、チェックは取り消し(`CANCELLED`)だけで答える。
 * マージの後の CI の待ちと失敗を、作るためである。ほかのコミットは、ないものとして答える(null)。
 * 引いたコミットの別名は `c<添字>`、変数は `o<添字>` である。
 *
 * @param call 読んだ `api graphql` の呼び出し。
 * @returns リポジトリの下に、別名ごとのコミットを並べた答え。
 */
export function mergeChecksAnswer(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
): Answer {
  const commits = Object.entries(call.variables)
    .filter(([key]) => /^o\d+$/.test(key))
    .map(([key, oid]) => [`c${key.slice(1)}`, mergeCheckOf(oid)]);
  return json({ data: { repository: Object.fromEntries(commits) } });
}

// 知っているマージのコミットの、チェックの集まりの状態と、チェックの結論。
const MERGE_CHECKS = new Map([
  [MERGE_COMMIT_SHA, { state: "SUCCESS", conclusions: ["SUCCESS"] }],
  [MERGE_COMMIT_SHA_FAILED, { state: "FAILURE", conclusions: ["FAILURE"] }],
  [MERGE_COMMIT_SHA_PENDING, { state: "PENDING", conclusions: [] }],
  [
    MERGE_COMMIT_SHA_CANCELLED,
    { state: "FAILURE", conclusions: ["CANCELLED"] },
  ],
]);

// チェックの集まり。結論ごとに、終わったチェックの実行を1つ並べる。
function rollupOf(state: string, conclusions: readonly string[]) {
  return {
    state,
    contexts: {
      totalCount: conclusions.length,
      nodes: conclusions.map((conclusion, index) => ({
        __typename: "CheckRun",
        name: `check-${index}`,
        status: "COMPLETED",
        conclusion,
      })),
    },
  };
}

// SHA ごとのコミットの答え。知らない SHA は null。
function mergeCheckOf(oid: unknown) {
  const checks = typeof oid === "string" ? MERGE_CHECKS.get(oid) : undefined;
  return checks === undefined
    ? null
    : {
        __typename: "Commit",
        statusCheckRollup: rollupOf(checks.state, checks.conclusions),
      };
}

/** 既定のブランチの先頭を読む問い合わせか。`gh-merge-checks.ts` の `DEFAULT_BRANCH_HEAD_QUERY` と、完全に同じものを指す。 */
export function isDefaultBranchHeadQuery(query: string): boolean {
  return query === DEFAULT_BRANCH_HEAD_QUERY;
}

/**
 * 既定のブランチの先頭を読む問い合わせに答える。
 *
 * 先頭のチェックは、いつも成功(`SUCCESS`)である。
 * 先頭は、知っているマージのコミットをすべて含む。ほかのコミットは、比べられない(`compare` が null)ものとして答える。
 *
 * @param call 読んだ `api graphql` の呼び出し。変数 `sha` が、含むかを確かめるコミット。
 * @returns 既定のブランチの先頭と、コミットとの比べ。
 */
export function defaultBranchHeadAnswer(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
): Answer {
  const known = MERGE_CHECKS.has(call.variables.sha ?? "");
  return json({
    data: {
      repository: {
        defaultBranchRef: {
          target: {
            __typename: "Commit",
            statusCheckRollup: rollupOf("SUCCESS", ["SUCCESS"]),
          },
          compare: known ? { aheadBy: 0 } : null,
        },
      },
    },
  });
}

/** 既定のブランチの CI を読む問い合わせか。`gh-merge-checks.ts` の `DEFAULT_BRANCH_CI_QUERY` と、完全に同じものを指す。 */
export function isDefaultBranchCiQuery(query: string): boolean {
  return query === DEFAULT_BRANCH_CI_QUERY;
}

/** 既定のブランチの CI を読む問い合わせに答える。先頭は `MERGE_COMMIT_SHA` で、落ちた手順はない。 */
export function defaultBranchCiAnswer(): Answer {
  return json({
    data: {
      repository: {
        defaultBranchRef: {
          target: {
            __typename: "Commit",
            oid: MERGE_COMMIT_SHA,
            statusCheckRollup: {
              contexts: {
                totalCount: 1,
                nodes: [
                  {
                    __typename: "CheckRun",
                    name: "check",
                    status: "COMPLETED",
                    conclusion: "SUCCESS",
                    checkSuite: { conclusion: "SUCCESS" },
                    steps: {
                      nodes: [{ name: "Run bun test", conclusion: "SUCCESS" }],
                    },
                  },
                ],
              },
            },
          },
        },
      },
    },
  });
}

/** Issue の足した後の変化を読む問い合わせか。`gh-issues.ts` の `CHANGE_QUERY` と、完全に同じものを指す。 */
export function isIssueChangesQuery(query: string): boolean {
  return query === CHANGE_QUERY;
}

/** ログインしているユーザーのコメントの本文を読む問い合わせか。`gh-issues.ts` の `COMMENT_BODY_QUERY` と、完全に同じものを指す。 */
export function isIssueCommentBodiesQuery(query: string): boolean {
  return query === COMMENT_BODY_QUERY;
}

/**
 * Issue の足した後の変化を読む問い合わせ(`gh-issues.ts` の `CHANGE_QUERY`)の答えを作る。
 *
 * 時刻と、コメントを書いた人の ID だけを答える。本文は、この問い合わせでは答えない。
 * 置き場にない ID は、本物の GitHub が引けないときと同じく、null で答える。
 *
 * @param ids 問い合わせた Issue の ID。
 * @param entries 置き場にある Issue。
 */
export function issueChangesAnswer(
  ids: readonly string[],
  entries: readonly FakeIssueEntry[],
): Answer {
  return json({
    data: {
      viewer: { id: VIEWER_USER_ID },
      nodes: ids.map((id) => {
        const hit = entries.find((entry) => entry.id === id);
        if (hit === undefined) return null;
        return {
          __typename: "Issue",
          id: hit.id,
          lastEditedAt: hit.changes?.lastEditedAt ?? null,
          userContentEdits: { nodes: [] },
          comments: {
            nodes: (hit.changes?.comments ?? []).map((comment) => ({
              id: comment.id,
              createdAt: comment.createdAt,
              author: {
                __typename: "User",
                id: comment.author === "viewer" ? VIEWER_USER_ID : "U_other",
              },
            })),
          },
        };
      }),
    },
  });
}

/**
 * ログインしているユーザーのコメントの本文を読む問い合わせ(`gh-issues.ts` の `COMMENT_BODY_QUERY`)の答えを作る。
 *
 * 置き場にないコメントは、null で答える。
 *
 * @param ids 問い合わせたコメントの ID。
 * @param entries 置き場にある Issue。
 */
export function issueCommentBodiesAnswer(
  ids: readonly string[],
  entries: readonly FakeIssueEntry[],
): Answer {
  const comments = entries.flatMap((entry) => entry.changes?.comments ?? []);
  return json({
    data: {
      nodes: ids.map((id) => {
        const hit = comments.find((comment) => comment.id === id);
        return hit === undefined
          ? null
          : { __typename: "IssueComment", id: hit.id, body: hit.body };
      }),
    },
  });
}

// 置き場の PR の1件。ラベルを付けた時刻と、PR の先頭のコミットを持つ。ラベルを付けたのは、ログインしているユーザーである。
// `state` を省くと、開いている。閉じるかマージすると、ラベルを付けた PR の一覧から外れ、状態の問い合わせが、その状態を答える。
// `authorId` を省くと、PR を書いたのは、ログインしているユーザーである。`isCrossRepository` を省くと、同じリポジトリのブランチの PR である。
const fakePullRequestSchema = z.strictObject({
  id: z.string(),
  number: z.number().int().positive(),
  labeledAt: z.iso.datetime(),
  headSha: z.string(),
  state: z.enum(["OPEN", "CLOSED", "MERGED"]).optional(),
  authorId: z.string().optional(),
  isCrossRepository: z.boolean().optional(),
  // 差分に出るファイル。省くと、差分のない PR である。
  files: z.array(z.string()).optional(),
  // 真なら、ログインしているユーザーの未送信のレビューが、既にある。
  pendingReview: z.union([z.boolean(), z.literal("factory")]).optional(),
  // 真なら、ファクトリーが書いた下書きを、利用者が捨てたものとして答える(読み戻す問い合わせに、出さない)。
  discardsDrafts: z.boolean().optional(),
  // 先頭のコミットのチェックの様子。省くと、チェックがない(`none`)。
  checks: z.enum(["none", "pending", "success", "failure"]).optional(),
});

// リポジトリごとの、ラベルを付けた PR の置き場のファイル。
const fakePullRequestsFileSchema = z.strictObject({
  pullRequests: z.array(fakePullRequestSchema),
});

/** リポジトリごとの、偽の PR の置き場のファイルの中身。 */
export type FakePullRequestsFile = z.infer<typeof fakePullRequestsFileSchema>;

/**
 * リポジトリの、レビューする PR を置くファイルの場所。ファイルがなければ、PR のないリポジトリとして答える。
 *
 * @param stateDir 偽の gh の置き場。
 * @param fullName `owner/name`。
 * @returns `<置き場>/pull-requests/<owner>/<name>.json`。
 */
export function pullRequestsPath(stateDir: string, fullName: string): string {
  return join(stateDir, "pull-requests", `${fullName}.json`);
}

/**
 * 偽の PR の置き場のファイルを、読めるかたちに直す。
 *
 * @param saved ファイルの中身。
 * @throws 形が違えば、zod の例外。書き間違えを、空の答えに黙って戻さないため。
 */
export function parsePullRequestsFile(saved: string): FakePullRequestsFile {
  return fakePullRequestsFileSchema.parse(JSON.parse(saved));
}

/** ラベルを付けた PR を読む問い合わせか。`gh-review-pull-requests.ts` の `QUERY` と、完全に同じものを指す。 */
export function isPullRequestsQuery(query: string): boolean {
  return query === PULL_REQUESTS_QUERY;
}

/**
 * ラベルを付けた PR を読む問い合わせの答えを作る。
 *
 * PR は1ページで返す。開いている PR だけを返し、ラベルは、問い合わせたラベルが付いたものとする。ラベルを付けたのは、ログインしているユーザーにする。
 * リポジトリは、置き場にあるものを、大文字と小文字を区別せずに引く。なければ、読めないリポジトリ(null)として答える。
 *
 * @param call 読んだ `api graphql` の呼び出し。
 * @param repositories 答えるリポジトリ。
 * @param file リポジトリの PR の置き場のファイル。なければ undefined。
 * @param labelExists リポジトリに、問い合わせたラベルがあるか。
 */
export function pullRequestsAnswer(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
  repositories: readonly FakeRepository[],
  file: FakePullRequestsFile | undefined,
  labelExists: boolean,
): Answer {
  const { wanted, hit } = findByName(call, repositories);
  if (hit === undefined) {
    const message = `Could not resolve to a Repository with the name '${wanted}'.`;
    return {
      exitCode: 1,
      stdout: JSON.stringify({
        data: { viewer: { id: VIEWER_USER_ID }, repository: null },
        errors: [{ type: "NOT_FOUND", path: ["repository"], message }],
      }),
      stderr: `gh: ${message}\n`,
    };
  }
  const label = call.variables.label ?? "";
  const actor = { __typename: "User", id: VIEWER_USER_ID };
  return json({
    data: {
      viewer: { id: VIEWER_USER_ID },
      repository: {
        id: fakeNodeId(hit.fullName),
        nameWithOwner: hit.fullName,
        label: labelExists ? { id: `L_${label}` } : null,
        pullRequests: {
          pageInfo: LAST_PAGE,
          nodes: (file?.pullRequests ?? [])
            .filter((pull) => (pull.state ?? "OPEN") === "OPEN")
            .map((pull) => ({
              id: pull.id,
              number: pull.number,
              url: `https://github.com/${hit.fullName}/pull/${pull.number}`,
              state: "OPEN",
              headRefOid: pull.headSha,
              labels: { nodes: [{ name: label }] },
              timelineItems: {
                nodes: [
                  {
                    __typename: "LabeledEvent",
                    createdAt: pull.labeledAt,
                    label: { name: label, updatedAt: pull.labeledAt },
                    actor,
                  },
                ],
              },
            })),
        },
      },
    },
  });
}

/** PR の状態を読む問い合わせか。`gh-review-pull-requests.ts` の `STATE_QUERY` と、完全に同じものを指す。 */
export function isPullRequestStatesQuery(query: string): boolean {
  return query === PULL_REQUEST_STATES_QUERY;
}

/** PR 1つの今の姿を読む問い合わせか。`gh-review-pull-requests.ts` の `SNAPSHOT_QUERY` と、完全に同じものを指す。 */
export function isPullRequestSnapshotQuery(query: string): boolean {
  return query === SNAPSHOT_QUERY;
}

/** PR の先頭のコミットのチェックを読む問い合わせか。`gh-review-pull-requests.ts` の `HEAD_CHECKS_QUERY` か `HEAD_CHECKS_WITHOUT_JOBS_QUERY` と、完全に同じものを指す。 */
export function isPullRequestHeadChecksQuery(query: string): boolean {
  return (
    query === HEAD_CHECKS_QUERY || query === HEAD_CHECKS_WITHOUT_JOBS_QUERY
  );
}

// PR の先頭のコミットのチェックを、番号で読む問い合わせか。`gh-ci-jobs.ts` の2つの問い合わせと、完全に同じものを指す。
function isCiChecksQuery(query: string): boolean {
  return query === CI_CHECKS_QUERY || query === CI_CHECKS_WITHOUT_JOBS_QUERY;
}

/** 置き場から読んだ、PR の見分けと姿。 */
export type FakePullRequestEntry = {
  readonly id: string;
  readonly repository: string;
  readonly number: number;
  readonly state: "OPEN" | "CLOSED" | "MERGED";
  readonly authorId: string;
  readonly isCrossRepository: boolean;
  readonly headSha: string;
  /** ログインしているユーザーがラベルを付けた時刻。 */
  readonly labeledAt: string;
  /** 差分に出るファイル。 */
  readonly files: readonly string[];
  /** ログインしているユーザーの未送信のレビューが、既にあるか。 */
  readonly pendingReview: boolean | "factory";
  /** ファクトリーが書いた下書きを、利用者が捨てたものとして答えるか。 */
  readonly discardsDrafts: boolean;
  /** 先頭のコミットのチェックの様子。 */
  readonly checks: FakeChecks;
};

/**
 * PR の状態を読む問い合わせの答えを作る。置き場にない ID は、本物の GitHub が引けないときと同じく、null で答える。
 *
 * @param ids 問い合わせた PR の ID。
 * @param entries 置き場にある PR。
 */
export function pullRequestStatesAnswer(
  ids: readonly string[],
  entries: readonly FakePullRequestEntry[],
): Answer {
  return json({
    data: {
      nodes: ids.map((id) => {
        const hit = entries.find((entry) => entry.id === id);
        return hit === undefined
          ? null
          : { __typename: "PullRequest", id: hit.id, state: hit.state };
      }),
    },
  });
}

/**
 * PR 1つの今の姿を読む問い合わせの答えを作る。置き場にない ID は、null で答える。
 *
 * @param id 問い合わせた PR の ID。
 * @param entries 置き場にある PR。
 */
export function pullRequestSnapshotAnswer(
  id: string,
  entries: readonly FakePullRequestEntry[],
): Answer {
  const hit = entries.find((entry) => entry.id === id);
  return json({
    data: {
      viewer: { id: VIEWER_USER_ID, login: VIEWER_LOGIN },
      node:
        hit === undefined
          ? null
          : {
              __typename: "PullRequest",
              id: hit.id,
              state: hit.state,
              isCrossRepository: hit.isCrossRepository,
              headRefOid: hit.headSha,
              // 偽のリポジトリの既定のブランチ。
              baseRefName: "main",
              lastEditedAt: null,
              editor: null,
              author: { __typename: "User", id: hit.authorId },
              repository: {
                id: fakeNodeId(hit.repository),
                nameWithOwner: hit.repository,
              },
              labels: { nodes: [{ name: REVIEW_LABEL }] },
              timelineItems: {
                nodes: [
                  {
                    __typename: "LabeledEvent",
                    createdAt: hit.labeledAt,
                    label: { name: REVIEW_LABEL, updatedAt: hit.labeledAt },
                    actor: { __typename: "User", id: VIEWER_USER_ID },
                  },
                ],
              },
              // 見本の PR は、タイトルを変えていない。
              titleEvents: { nodes: [] },
            },
    },
  });
}

/**
 * 偽の PR の先頭のコミットのチェックの様子。
 *
 * - `none`: チェックが1つもない
 * - `pending`: 1つが通り、1つがまだ動いている
 * - `success`: すべて通った
 * - `failure`: 1つが通り、1つが失敗した
 */
export type FakeChecks = "none" | "pending" | "success" | "failure";

// チェックの様子ごとの、チェックの実行の答え。名前は、このリポジトリの CI の名前に合わせる。
const FAKE_CHECK_RUNS: Readonly<
  Record<
    Exclude<FakeChecks, "none">,
    {
      readonly rollup: string;
      readonly runs: readonly (readonly [string, string, string | null])[];
    }
  >
> = {
  pending: {
    rollup: "PENDING",
    runs: [
      ["check", "COMPLETED", "SUCCESS"],
      ["e2e", "IN_PROGRESS", null],
    ],
  },
  success: {
    rollup: "SUCCESS",
    runs: [
      ["check", "COMPLETED", "SUCCESS"],
      ["e2e", "COMPLETED", "SUCCESS"],
    ],
  },
  failure: {
    rollup: "FAILURE",
    runs: [
      ["check", "COMPLETED", "SUCCESS"],
      ["e2e", "COMPLETED", "FAILURE"],
    ],
  },
};

// チェックの実行が始まった時刻と、終わった時刻。どのジョブも同じにする。
const FAKE_JOB_STARTED_AT = "2026-12-09T00:00:00Z";
const FAKE_JOB_COMPLETED_AT = "2026-12-09T00:01:00Z";

/** チェックの実行の ID の始まり。PR の番号と、実行の順番から、ID を作る。 */
export const FAKE_JOB_ID_BASE = 90_000_000;

// PR の、`index` 番目のチェックの実行の ID。
function jobIdOf(number: number, index: number): number {
  return FAKE_JOB_ID_BASE + number * 10 + index;
}

// 失敗したジョブのログ。GitHub の実物と同じく、行頭に時刻を持ち、色の指定を含む平文である。
const FAKE_JOB_LOG = `${[
  "2026-12-09T00:00:01.0000000Z ##[group]Run bun run e2e",
  "2026-12-09T00:00:01.1000000Z ##[endgroup]",
  "2026-12-09T00:00:20.0000000Z error: expect(received).toBe(expected)",
  "2026-12-09T00:00:20.1000000Z \u001b[31m(fail)\u001b[0m opens the list",
  "2026-12-09T00:00:30.0000000Z ##[error]Process completed with exit code 1.",
  "2026-12-09T00:00:31.0000000Z Post job cleanup.",
].join("\n")}\n`;

/**
 * `gh api --method GET repos/<owner>/<name>/actions/jobs/<ID>` と、その下の `/logs` の答えを作る。
 *
 * ジョブは、終わったチェックの実行の数だけある。知らないジョブは、HTTP 404 で答える。
 *
 * @param path REST のパス。
 * @param entries 置き場にある PR。
 * @returns 答え。ジョブのパスでなければ undefined。
 */
export function jobReadAnswer(
  path: string,
  entries: readonly FakePullRequestEntry[],
): Answer | undefined {
  const match = /^repos\/([^/]+\/[^/]+)\/actions\/jobs\/(\d+)(\/logs)?$/.exec(
    path,
  );
  if (match === null) return undefined;
  const id = Number.parseInt(match[2] ?? "", 10);
  const [run] = entries
    .filter((entry) => entry.repository === match[1])
    .flatMap((entry) =>
      entry.checks === "none"
        ? []
        : FAKE_CHECK_RUNS[entry.checks].runs.filter(
            ([, , conclusion], index) =>
              conclusion !== null && jobIdOf(entry.number, index) === id,
          ),
    );
  if (run === undefined) return REST_NOT_FOUND;
  if (match[3] !== undefined) {
    return { exitCode: 0, stdout: FAKE_JOB_LOG, stderr: "" };
  }
  const conclusion = run[2]?.toLowerCase() ?? null;
  return json({
    id,
    name: run[0],
    status: "completed",
    conclusion,
    steps: [
      {
        name: "Run bun run e2e",
        status: "completed",
        conclusion,
        number: 1,
        started_at: "2026-12-09T00:00:01Z",
        completed_at: "2026-12-09T00:00:30Z",
      },
      {
        name: "Complete job",
        status: "completed",
        conclusion: "success",
        number: 2,
        started_at: "2026-12-09T00:00:31Z",
        completed_at: FAKE_JOB_COMPLETED_AT,
      },
    ],
  });
}

/**
 * PR の先頭のコミットのチェックを読む問い合わせの答えを作る。置き場にない ID は、null で答える。
 *
 * チェックの様子(`checks`)が `none` の PR は、チェックの集まりを null で答える。
 * ほかは、チェックの実行を2つ答える。どれも、GitHub Actions のジョブである。
 *
 * @param id 問い合わせた PR の ID。
 * @param entries 置き場にある PR。
 * @param withJobs ジョブを引くための欄も答えるか。頼まれていない欄を答えると、本物とずれる。
 */
export function pullRequestHeadChecksAnswer(
  id: string,
  entries: readonly FakePullRequestEntry[],
  withJobs = true,
): Answer {
  const hit = entries.find((entry) => entry.id === id);
  return json({
    data: { node: hit === undefined ? null : headChecksNode(hit, withJobs) },
  });
}

// PR の先頭のコミットのチェックを、番号で読む問い合わせの答え。中身は、ID で読むときと同じである。
function ciChecksAnswer(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
  entries: readonly FakePullRequestEntry[],
): Answer {
  const { owner, name, number } = call.variables;
  const hit = entries.find(
    (entry) =>
      entry.repository === `${owner}/${name}` &&
      entry.number === Number(number),
  );
  return json({
    data: {
      repository: {
        pullRequest:
          hit === undefined
            ? null
            : headChecksNode(hit, call.query === CI_CHECKS_QUERY),
      },
    },
  });
}

// PR の先頭のコミットのチェックの、GraphQL の形。
function headChecksNode(hit: FakePullRequestEntry, withJobs: boolean) {
  const scenario =
    hit.checks === "none" ? undefined : FAKE_CHECK_RUNS[hit.checks];
  return {
    __typename: "PullRequest",
    id: hit.id,
    state: hit.state,
    commits: {
      nodes: [
        {
          commit: {
            oid: hit.headSha,
            statusCheckRollup:
              scenario === undefined
                ? null
                : {
                    state: scenario.rollup,
                    contexts: {
                      totalCount: scenario.runs.length,
                      nodes: scenario.runs.map(
                        ([name, status, conclusion], index) => ({
                          __typename: "CheckRun",
                          ...(withJobs
                            ? {
                                databaseId: jobIdOf(hit.number, index),
                                startedAt: FAKE_JOB_STARTED_AT,
                                completedAt:
                                  conclusion === null
                                    ? null
                                    : FAKE_JOB_COMPLETED_AT,
                              }
                            : {}),
                          name,
                          status,
                          conclusion,
                          checkSuite: {
                            ...(withJobs
                              ? {
                                  app: { slug: "github-actions" },
                                  workflowRun: { databaseId: hit.number },
                                }
                              : {}),
                            conclusion,
                          },
                        }),
                      ),
                    },
                  },
          },
        },
      ],
    },
  };
}

// 置き場の `reviews.jsonl` の1行の形。
const fakeReviewSchema = z.object({
  id: z.number().int(),
  repository: z.string(),
  number: z.number().int(),
  draft: z.boolean(),
  body: z.string(),
  comments: z.array(z.object({ path: z.string(), body: z.string() })),
});

/** 偽の gh が作った、レビューの1件。置き場の `reviews.jsonl` の1行である。 */
export type FakeReview = z.infer<typeof fakeReviewSchema>;

// レビューの作成の要求。`gh-reviews.ts` の `createReview` が標準入力に渡す形である。
const reviewRequestSchema = z.object({
  commit_id: z.string().optional(),
  body: z.string(),
  event: z.literal("COMMENT").optional(),
  comments: z
    .array(
      z.object({
        path: z.string(),
        line: z.number().int(),
        side: z.literal("RIGHT"),
        body: z.string(),
      }),
    )
    .optional(),
});

// コミットステータスの作成の要求。
const statusRequestSchema = z.object({
  state: z.enum(["success", "pending"]),
  context: z.string(),
  description: z.string(),
});

// 偽の差分の1ファイルの行数。レビューが指す行は、この中にある。
const FAKE_PATCH_LINES = 80;

// 差分の1ファイルの patch。すべての行を追加した1つのまとまりにする。
function fakePatch(): string {
  const lines = Array.from(
    { length: FAKE_PATCH_LINES },
    (_, index) => `+line ${index + 1}`,
  );
  return [`@@ -0,0 +1,${FAKE_PATCH_LINES} @@`, ...lines].join("\n");
}

/** 偽のレビューの ID の起点。ほかの ID と見分けるため。 */
export const FAKE_REVIEW_ID_BASE = 7000;

// レビューの URL。
function reviewUrl(review: {
  readonly repository: string;
  readonly number: number;
  readonly id: number;
}): string {
  return `https://github.com/${review.repository}/pull/${review.number}#pullrequestreview-${review.id}`;
}

// 読み書きの対象の PR を、リポジトリの名前(大文字と小文字は区別しない)と番号で引く。
function entryOf(
  entries: readonly FakePullRequestEntry[],
  repository: string,
  number: number,
): FakePullRequestEntry | undefined {
  return entries.find(
    (candidate) =>
      candidate.repository.toLowerCase() === repository.toLowerCase() &&
      candidate.number === number,
  );
}

const UNSUPPORTED_REST = (path: string): Answer => ({
  exitCode: 2,
  stdout: "",
  stderr: `fake gh: unsupported request: ${path}\n`,
});

// 取り込み先のブランチと、コミットの比較(`compare/<ブランチ>...<sha>`)の答え。
// 偽の PR は、今の先頭のコミットしか持たない。その先頭に一致するコミットだけが引け、ファイルは、PR の差分と同じものを、1ページ目にだけ返す。
// 知らないコミットは、本物の GitHub と同じく、HTTP 404 で答える。
function compareAnswer(
  call: Extract<GhCall, { readonly kind: "rest_read" }>,
  entries: readonly FakePullRequestEntry[],
  repository: string,
  sha: string,
): Answer {
  const entry = entries.find(
    (candidate) =>
      candidate.repository.toLowerCase() === repository.toLowerCase() &&
      candidate.headSha === sha,
  );
  if (entry === undefined) return REST_NOT_FOUND;
  return json({
    status: "ahead",
    files:
      call.fields.page === "1"
        ? entry.files.map((filename) => ({ filename, patch: fakePatch() }))
        : [],
  });
}

/**
 * `gh api --method GET repos/<owner>/<name>/pulls/<番号>/...` の答えを作る。
 *
 * 差分(`files`)は、置き場の PR のファイルを、1ページ目だけに返す。2ページ目からは空である。
 * レビューの行コメント(`reviews/<ID>/comments`)は、作ったレビューの行コメントの数だけ、ID とノードの ID とパスと本文を返す。本文は、書いたままである。
 * GitHub の実物と同じ古い形で、ファイルの行(`line`、`original_line`)のキーはなく、差分の中の位置(`position`)を持つ。
 * 知らない PR とレビューは、HTTP 404 で答える。ほかのパスは 2 で終わる。
 *
 * @param call 読んだ呼び出し。
 * @param entries 置き場にある PR。
 * @param reviews これまでに作ったレビュー。
 */
export function reviewReadAnswer(
  call: Extract<GhCall, { readonly kind: "rest_read" }>,
  entries: readonly FakePullRequestEntry[],
  reviews: readonly FakeReview[],
): Answer {
  const compared =
    /^repos\/([^/]+\/[^/]+)\/compare\/.+\.\.\.([0-9a-f]{40,64})$/.exec(
      call.path,
    );
  if (compared !== null) {
    return compareAnswer(call, entries, compared[1] ?? "", compared[2] ?? "");
  }
  const match =
    /^repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/(?:(files)|reviews\/(\d+)\/comments)$/.exec(
      call.path,
    );
  if (match === null) return UNSUPPORTED_REST(call.path);
  const number = Number.parseInt(match[2] ?? "", 10);
  const entry = entryOf(entries, match[1] ?? "", number);
  if (entry === undefined) return REST_NOT_FOUND;
  const firstPage = call.fields.page === "1";
  if (match[3] === "files") {
    return json(
      firstPage
        ? entry.files.map((filename) => ({ filename, patch: fakePatch() }))
        : [],
    );
  }
  const reviewId = Number.parseInt(match[4] ?? "", 10);
  const review = reviews.find(
    (candidate) =>
      candidate.id === reviewId &&
      candidate.repository === entry.repository &&
      candidate.number === number,
  );
  if (review === undefined) return REST_NOT_FOUND;
  return json(
    firstPage
      ? review.comments.map((comment, index) => ({
          id: reviewCommentDatabaseId(review, index),
          node_id: reviewCommentId(review, index),
          path: comment.path,
          body: comment.body,
          position: index + 1,
          original_position: index + 1,
        }))
      : [],
  );
}

// JSON を読む。読めなければ null。
function parseJsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * `gh api --method POST repos/<owner>/<name>/...` の答えを作る。
 *
 * レビューの作成(`pulls/<番号>/reviews`)は、要求の形を確かめ、新しい ID を振って答える。`event` がなければ、未送信の下書きである。
 * コミットステータスの作成(`statuses/<sha>`)は、成功した状態の要求だけを受ける。
 * 知らない PR は HTTP 404 で、形の違う要求とほかのパスは 2 で終わる。
 *
 * @param path REST のパス。
 * @param stdin 標準入力の JSON。
 * @param entries 置き場にある PR。
 * @param nextId 次に振る ID。
 * @returns 答えと、作ったレビュー(レビューの作成のときだけ。ほかは null)。
 */
export function reviewWriteAnswer(
  path: string,
  stdin: string,
  entries: readonly FakePullRequestEntry[],
  nextId: number,
): { readonly answer: Answer; readonly review: FakeReview | null } {
  const body = parseJsonOrNull(stdin);
  if (/^repos\/[^/]+\/[^/]+\/statuses\/[0-9a-f]{40,64}$/.test(path)) {
    return statusRequestSchema.safeParse(body).success
      ? { answer: json({ id: nextId }), review: null }
      : { answer: UNSUPPORTED_REST(path), review: null };
  }
  const match = /^repos\/([^/]+\/[^/]+)\/pulls\/(\d+)\/reviews$/.exec(path);
  const request = reviewRequestSchema.safeParse(body);
  if (match === null || !request.success) {
    return { answer: UNSUPPORTED_REST(path), review: null };
  }
  const number = Number.parseInt(match[2] ?? "", 10);
  const entry = entryOf(entries, match[1] ?? "", number);
  if (entry === undefined) return { answer: REST_NOT_FOUND, review: null };
  const review: FakeReview = {
    id: nextId,
    repository: entry.repository,
    number,
    draft: request.data.event === undefined,
    body: request.data.body,
    comments: (request.data.comments ?? []).map((comment) => ({
      path: comment.path,
      body: comment.body,
    })),
  };
  return {
    answer: json({
      id: review.id,
      node_id: `PRR_${review.id}`,
      html_url: reviewUrl(review),
      state: review.draft ? "PENDING" : "COMMENTED",
    }),
    review,
  };
}

/** ログインしているユーザーのログイン名を読む問い合わせか。`gh-reviews.ts` の `VIEWER_LOGIN_QUERY` と同じ文である。 */
export function isViewerLoginQuery(query: string): boolean {
  return query === VIEWER_LOGIN_QUERY;
}

/** ログイン名を答える。 */
export function viewerLoginAnswer(): Answer {
  return json({ data: { viewer: { login: VIEWER_LOGIN } } });
}

/** ログインしているユーザーが、PR に書いたレビューを読む問い合わせか。`gh-reviews.ts` の `VIEWER_REVIEWS_QUERY` と、完全に同じものを指す。 */
export function isViewerReviewsQuery(query: string): boolean {
  return query === VIEWER_REVIEWS_QUERY;
}

/**
 * ログインしているユーザーのレビューを読む問い合わせの答えを作る。
 *
 * 作ったレビューは、送ったもの(`COMMENTED`)も下書き(`PENDING`)も、ログインしているユーザーのものとして返す。
 * 置き場の PR の `pendingReview` が真なら、ファクトリーの印のない未送信のレビューを、ほかに1件足す。
 * 置き場にない ID は、null のノードで答える。
 *
 * @param id 問い合わせた PR の ID。
 * @param entries 置き場にある PR。
 * @param reviews これまでに作ったレビュー。
 */
export function viewerReviewsAnswer(
  id: string,
  entries: readonly FakePullRequestEntry[],
  reviews: readonly FakeReview[],
): Answer {
  const entry = entries.find((candidate) => candidate.id === id);
  if (entry === undefined) {
    return json({ data: { node: null } });
  }
  const author = { login: VIEWER_LOGIN };
  const own = reviews
    .filter(
      (review) =>
        review.repository === entry.repository &&
        review.number === entry.number &&
        // 捨てられた下書きは、読み戻す問い合わせに出ない。
        !(entry.discardsDrafts && review.draft),
    )
    .map((review) => ({
      id: `PRR_${review.id}`,
      databaseId: review.id,
      state: review.draft ? "PENDING" : "COMMENTED",
      body: review.body,
      url: reviewUrl(review),
      author,
    }));
  const pendingId = FAKE_REVIEW_ID_BASE - entry.number;
  const pending = entry.pendingReview
    ? [
        {
          id: `PRR_pending_${entry.number}`,
          databaseId: pendingId,
          state: "PENDING",
          // ファクトリーの印を持つ下書きは、ファクトリーが前に書いたものである。
          body:
            entry.pendingReview === "factory"
              ? `${FACTORY_POST_MARKER}\n\n${reviewMarker("fake-left-behind")}`
              : "",
          url: reviewUrl({
            repository: entry.repository,
            number: entry.number,
            id: pendingId,
          }),
          author,
        },
      ]
    : [];
  const nodes = [...pending, ...own];
  return json({
    data: {
      node: {
        __typename: "PullRequest",
        reviews: { totalCount: nodes.length, nodes },
      },
    },
  });
}

// 見本のプロダクトが使うラベルの名前。接頭辞は、ファクトリーの既定のもの。
const REVIEW_LABEL = issueLabelName(DEFAULT_ISSUE_LABEL_PREFIX);

// 更新の時刻を、`since` より前に置くときの余裕。時計の刻みの差で、静かな時間に1ミリ秒足りなくならないため。
const QUIET_MARGIN_MS = 3000;

/**
 * コメントの更新の時刻。作成の時刻(`since`)から、静かな時間(`INTAKE_QUIET_PERIOD_MS`)と余裕を引く。
 *
 * サーバーは、一番新しい更新から静かな時間が過ぎるまで、コメントを受け取らない。本番の決まりをゆるめず、見本の側の時刻をずらす。
 *
 * @param since コメントの作成の時刻(ISO 8601)。
 * @returns 更新の時刻(ISO 8601)。
 */
export function commentUpdatedAt(since: string): string {
  return new Date(
    Date.parse(since) - INTAKE_QUIET_PERIOD_MS - QUIET_MARGIN_MS,
  ).toISOString();
}

// 置き場のコメントの1件。`kind` は、問い合わせの答えの種別に合わせる。
// 行コメントは、パス、行、差分の断片を持つ。PR の会話のコメントは持たない。
const fakeCommentSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("issue_comment"),
    id: z.string(),
    databaseId: z.number().int(),
    body: z.string(),
  }),
  z.strictObject({
    kind: z.literal("review_comment"),
    id: z.string(),
    databaseId: z.number().int(),
    body: z.string(),
    path: z.string(),
    line: z.number().int(),
    diffHunk: z.string(),
  }),
]);

// PR ごとのコメントの置き場のファイル。`since` は、すべてのコメントの作成と更新の時刻になる。
const fakeCommentsFileSchema = z.strictObject({
  since: z.iso.datetime(),
  comments: z.array(fakeCommentSchema),
});

/** PR ごとの、偽のコメントの置き場のファイルの中身。 */
export type FakeCommentsFile = z.infer<typeof fakeCommentsFileSchema>;

/**
 * PR のコメントを置くファイルの場所。ファイルがなければ、コメントのない PR として答える。
 *
 * @param stateDir 偽の gh の置き場。
 * @param number PR の番号。
 * @returns `<置き場>/comments-<番号>.json`。
 */
export function commentsPath(stateDir: string, number: number): string {
  return join(stateDir, `comments-${number}.json`);
}

/**
 * 偽のコメントの置き場のファイルを、読めるかたちに直す。
 *
 * @param saved ファイルの中身。
 * @throws 形が違えば、zod の例外。書き間違えを、空の答えに黙って戻さないため。
 */
export function parseCommentsFile(saved: string): FakeCommentsFile {
  return fakeCommentsFileSchema.parse(JSON.parse(saved));
}

// コメントの印。書き手は、すべてログインしているユーザーにする。
function commentMarks(
  comment: FakeCommentsFile["comments"][number],
  since: string,
) {
  return {
    id: comment.id,
    databaseId: comment.databaseId,
    createdAt: since,
    updatedAt: commentUpdatedAt(since),
    lastEditedAt: null,
    isMinimized: false,
    createdViaEmail: false,
    author: { __typename: "User", id: VIEWER_USER_ID },
    editor: null,
  };
}

const LAST_PAGE = { hasNextPage: false, endCursor: null };

// コメントの置き場のファイルがない PR の、ファクトリーが書いたレビューの行コメントの作成の時刻。
const REVIEW_THREAD_SINCE = "2026-12-01T00:00:00.000Z";

// ブランチを引けない PR に、ファクトリーがレビューを書いたときの、PR の先頭。どのブランチの先頭でもない。
const UNKNOWN_BRANCH_HEAD = "0".repeat(40);

// ファクトリーが書いたレビューの、行コメントの ID。`reviews/<ID>/comments` の答えと同じである。
function reviewCommentId(review: { readonly id: number }, index: number) {
  return `PRRC_${review.id}_${index}`;
}

// 行コメントの整数の ID。同じ PR の中で、レビューの順、レビューの中の順に、大きくなる。
function reviewCommentDatabaseId(
  review: { readonly id: number },
  index: number,
) {
  return review.id * 1000 + index + 1;
}

/**
 * PR のコメントの印を読む、1回目の問い合わせ(`gh-comments.ts` の `META_QUERY`)の答えを作る。
 *
 * 本文、パス、差分の断片は、答えに入れない。3つの一覧は、いつも1ページで返す。
 * PR の作者と、コメントの書き手と、読み手は、ログインしているユーザーにする。
 *
 * @param input `head` は PR のブランチの先頭。なければ、PR が読めないものとして答える。
 *   `state` は PR の状態(`OPEN`、`MERGED`、`CLOSED`)。`file` はコメントの置き場のファイル。
 * @returns gh の終了コードと標準出力。
 */
export function commentMetaAnswer(input: {
  readonly number: number;
  readonly head: string | undefined;
  readonly state: string;
  readonly file: FakeCommentsFile | undefined;
  /** この PR に、ファクトリーが書いたレビュー。送ったレビューの行コメントが、スレッドとして出る。 */
  readonly reviews?: readonly FakeReview[];
  /** 解決済みのスレッドの ID。 */
  readonly resolved?: ReadonlySet<string>;
  /** PR の ID(ノードの ID)。足した PR は、置き場に決めた ID を持つ。省くと、番号から決める。 */
  readonly pullRequestId?: string;
}): Answer {
  const { file } = input;
  const since = file?.since ?? REVIEW_THREAD_SINCE;
  // ファクトリーが作っていない PR(足した PR)は、ブランチの先頭を引けない。ファクトリーがレビューを書いた PR は、読めるものとして、決まった先頭で答える。
  const head =
    input.head ??
    ((input.reviews ?? []).length > 0 ? UNKNOWN_BRANCH_HEAD : undefined);
  const reviewThreads = (input.reviews ?? [])
    .filter((review) => !review.draft)
    .flatMap((review) =>
      review.comments.map((_, index) => {
        const id = reviewCommentId(review, index);
        return {
          id: `PRRT_${id}`,
          isResolved: input.resolved?.has(`PRRT_${id}`) ?? false,
          comments: {
            pageInfo: LAST_PAGE,
            nodes: [
              {
                id,
                databaseId: review.id * 100 + index,
                createdAt: since,
                updatedAt: commentUpdatedAt(since),
                lastEditedAt: null,
                isMinimized: false,
                createdViaEmail: false,
                author: { __typename: "User", id: VIEWER_USER_ID },
                editor: null,
                state: "SUBMITTED",
              },
            ],
          },
        };
      }),
    );
  const comments = (file?.comments ?? []).map((comment) => ({
    comment,
    marks: commentMarks(comment, file?.since ?? ""),
  }));
  const pullRequest =
    head === undefined
      ? null
      : {
          id: input.pullRequestId ?? `PR_${input.number}`,
          headRefOid: head,
          state: input.state,
          author: { __typename: "User", id: VIEWER_USER_ID },
          comments: {
            pageInfo: LAST_PAGE,
            nodes: comments
              .filter(({ comment }) => comment.kind === "issue_comment")
              .map(({ marks }) => marks),
          },
          reviews: { pageInfo: LAST_PAGE, nodes: [] },
          reviewThreads: {
            pageInfo: LAST_PAGE,
            nodes: [
              ...comments
                .filter(({ comment }) => comment.kind === "review_comment")
                .map(({ comment, marks }) => ({
                  id: `PRRT_${comment.id}`,
                  isResolved:
                    input.resolved?.has(`PRRT_${comment.id}`) ?? false,
                  comments: {
                    pageInfo: LAST_PAGE,
                    nodes: [{ ...marks, state: "SUBMITTED" }],
                  },
                })),
              ...reviewThreads,
            ],
          },
        };
  return json({
    data: {
      viewer: { id: VIEWER_USER_ID },
      repository: { pullRequest },
    },
  });
}

/**
 * コメントの本文と位置を読む、2回目の問い合わせ(`gh-comments.ts` の `CONTENT_QUERY`)の答えを作る。
 *
 * 見つからない ID は、消えたコメントとして null で答える。
 * 行コメントを付けたコミットは、その PR のブランチの先頭にする。ファクトリーが push したコミットなので、パスと差分の断片が残る。
 *
 * @param ids 頼まれたノードの ID。
 * @param sources 引き当てるコメントの置き場のファイルと、その PR のブランチの先頭。すべての PR のものを渡す。先頭が引けない PR は undefined。
 * @returns gh の終了コードと標準出力。
 */
export function commentContentAnswer(
  ids: readonly string[],
  sources: readonly {
    readonly file: FakeCommentsFile;
    readonly head: string | undefined;
  }[],
): Answer {
  const nodes = ids.map((id) => {
    for (const { file, head } of sources) {
      const comment = file.comments.find((candidate) => candidate.id === id);
      if (comment === undefined) continue;
      const base = {
        id: comment.id,
        updatedAt: commentUpdatedAt(file.since),
        isMinimized: false,
        editor: null,
        body: comment.body,
      };
      return comment.kind === "issue_comment"
        ? { __typename: "IssueComment", ...base }
        : {
            __typename: "PullRequestReviewComment",
            ...base,
            path: comment.path,
            line: comment.line,
            originalLine: comment.line,
            startLine: null,
            diffHunk: comment.diffHunk,
            outdated: false,
            originalCommit: head === undefined ? null : { oid: head },
          };
    }
    return null;
  });
  return json({ data: { nodes } });
}

/**
 * PR の印を読む問い合わせか。
 *
 * `gh-comments.ts` の `META_QUERY`(1回目。スレッドの一覧を読む)と、`HEAD_QUERY`(書き込みの直前の、軽い確かめ)の、どちらかと完全に同じものを指す。
 * 軽い方は、答えの余分な項目を読まないので、同じ答えを返す。
 */
export function isCommentMetaQuery(query: string): boolean {
  return query === META_QUERY || query === HEAD_QUERY;
}

/** 2回目の問い合わせか。`gh-comments.ts` の `CONTENT_QUERY` と、完全に同じものを指す。 */
export function isCommentContentQuery(query: string): boolean {
  return query === CONTENT_QUERY;
}

// 置き場の、ファクトリーの指摘への返信の1件。`reviewId` と `rootIndex` が、返信がある行のコメントを指す(`PRRC_<reviewId>_<rootIndex>`)。
const fakeReplySchema = z.strictObject({
  id: z.string(),
  reviewId: z.number().int(),
  rootIndex: z.number().int(),
  authorId: z.string(),
  authorLogin: z.string(),
  association: z.string(),
  body: z.string(),
  path: z.string(),
  line: z.number().int(),
  createdAt: z.iso.datetime(),
});

// PR ごとの、返信の置き場のファイル。`rootCreatedAt` は、スレッドの最初のコメントを書いた時刻である。
const fakeRepliesFileSchema = z.strictObject({
  rootCreatedAt: z.iso.datetime(),
  replies: z.array(fakeReplySchema),
});

/** PR ごとの、偽の返信の置き場のファイルの中身。 */
export type FakeRepliesFile = z.infer<typeof fakeRepliesFileSchema>;

/**
 * 返信を置くファイルの場所。ファイルがなければ、返信のない PR として答える。
 *
 * @param stateDir 偽の gh の置き場。
 * @param number PR の番号。
 * @returns `<置き場>/replies-<番号>.json`。
 */
export function repliesPath(stateDir: string, number: number): string {
  return join(stateDir, `replies-${number}.json`);
}

/**
 * 偽の返信の置き場のファイルを、読めるかたちに直す。
 *
 * @param saved ファイルの中身。
 * @throws 形が違えば、zod の例外。書き間違えを、空の答えに黙って戻さないため。
 */
export function parseRepliesFile(saved: string): FakeRepliesFile {
  return fakeRepliesFileSchema.parse(JSON.parse(saved));
}

/** 返信の印を読む問い合わせか。`gh-review-replies.ts` の `REPLIES_QUERY` と、完全に同じものを指す。 */
export function isReplyScanQuery(query: string): boolean {
  return query === REPLIES_QUERY;
}

/**
 * 返信の印を読む問い合わせ(`gh-review-replies.ts` の `REPLIES_QUERY`)の答えを作る。
 *
 * 作ったレビューの行のコメントごとに、スレッドを1つ作る。スレッドの最初のコメントは、ログインしているユーザーが書いたものにする。
 * 返信は、置き場のファイルのものを、指す行のコメントのスレッドに入れる。更新の時刻は、静かな時間を過ぎたものにする。
 *
 * @param entry 置き場の PR。なければ、PR が読めないものとして答える。
 * @param file 返信の置き場のファイル。なければ、返信のない PR として答える。
 * @param reviews これまでに作ったレビュー。
 * @param resolved 解決済みのスレッドの ID。解決した書き込みの後は、スレッドが解決済みとして出る。
 */
export function replyScanAnswer(
  entry: FakePullRequestEntry | undefined,
  file: FakeRepliesFile | undefined,
  reviews: readonly FakeReview[],
  resolved: ReadonlySet<string> = new Set(),
): Answer {
  const viewer = { id: VIEWER_USER_ID };
  if (entry === undefined) {
    return json({ data: { viewer, repository: { pullRequest: null } } });
  }
  const rootAt = file?.rootCreatedAt ?? "2026-12-01T00:00:00.000Z";
  const marks = (createdAt: string) => ({
    createdAt,
    updatedAt: commentUpdatedAt(createdAt),
    lastEditedAt: null,
    isMinimized: false,
    createdViaEmail: false,
    editor: null,
  });
  const threads = reviews
    .filter(
      (review) =>
        review.repository === entry.repository &&
        review.number === entry.number,
    )
    .flatMap((review) =>
      review.comments.map((_, index) => ({
        isResolved: resolved.has(`PRRT_${reviewCommentId(review, index)}`),
        comments: {
          pageInfo: LAST_PAGE,
          nodes: [
            {
              id: `PRRC_${review.id}_${index}`,
              ...marks(rootAt),
              updatedAt: rootAt,
              state: review.draft ? "PENDING" : "SUBMITTED",
              authorAssociation: "OWNER",
              author: {
                __typename: "User",
                login: VIEWER_LOGIN,
                id: VIEWER_USER_ID,
              },
            },
            ...(file?.replies ?? [])
              .filter(
                (reply) =>
                  reply.reviewId === review.id && reply.rootIndex === index,
              )
              .map((reply) => ({
                id: reply.id,
                ...marks(reply.createdAt),
                state: "SUBMITTED",
                authorAssociation: reply.association,
                author: {
                  __typename: "User",
                  login: reply.authorLogin,
                  id: reply.authorId,
                },
              })),
          ],
        },
      })),
    );
  return json({
    data: {
      viewer,
      repository: {
        pullRequest: {
          id: entry.id,
          state: entry.state,
          author: { __typename: "User", id: entry.authorId },
          reviewThreads: { pageInfo: LAST_PAGE, nodes: threads },
        },
      },
    },
  });
}

/**
 * 返信の本文と位置を読む問い合わせの、返信の1件の答えを作る。
 *
 * @param id 頼まれたノードの ID。
 * @param files すべての PR の返信の置き場のファイル。
 * @returns 返信が見つかれば、本文と位置を持つノード。なければ null。
 */
export function replyContentNode(
  id: string,
  files: readonly FakeRepliesFile[],
): unknown {
  for (const file of files) {
    const reply = file.replies.find((candidate) => candidate.id === id);
    if (reply === undefined) continue;
    return {
      __typename: "PullRequestReviewComment",
      id: reply.id,
      updatedAt: commentUpdatedAt(reply.createdAt),
      isMinimized: false,
      editor: null,
      body: reply.body,
      path: reply.path,
      line: reply.line,
      originalLine: reply.line,
      startLine: null,
      diffHunk: "@@ -0,0 +1,80 @@",
      outdated: false,
      originalCommit: null,
    };
  }
  return null;
}

/** ユーザーのリポジトリでの役割を読む REST の問い合わせか。 */
export function isRoleRead(path: string): boolean {
  return /^repos\/[^/]+\/[^/]+\/collaborators\/[^/]+\/permission$/.test(path);
}

/** 役割の答え。見本の返信を書く人は、書き込める人にする。 */
export function roleAnswer(): Answer {
  return json({ permission: "write", role_name: "write" });
}

async function readText(path: string): Promise<string | undefined> {
  return existsSync(path) ? Bun.file(path).text() : undefined;
}

// 置き場のファイルの形。省いた項目は、既定(ADMIN、アーカイブなし、公開、安全な CI)のままにする。
// `ci` は、書き間違えた項目名が安全な既定に黙って戻らないように、知らない項目を断る。
const overrideSchema = z.strictObject({
  viewerPermission: z.string().optional(),
  isArchived: z.boolean().optional(),
  isPrivate: z.boolean().optional(),
  ci: z
    .strictObject({
      actionsEnabled: z.boolean().optional(),
      secrets: z.array(z.string()).optional(),
      environments: z
        .array(
          z.strictObject({
            name: z.string(),
            secrets: z.array(z.string()),
            protectedBranches: z.boolean().default(false),
          }),
        )
        .optional(),
      tokenWrite: z.boolean().optional(),
      protectionRules: z.array(z.string()).optional(),
      rulesets: z
        .array(
          z.strictObject({
            include: z.array(z.string()),
            enforcement: z
              .enum(["active", "evaluate", "disabled"])
              .default("active"),
            target: z.enum(["branch", "tag", "push"]).default("branch"),
          }),
        )
        .optional(),
      workflows: z
        .array(z.strictObject({ path: z.string(), content: z.string() }))
        .optional(),
    })
    .optional(),
});

/**
 * 置き場の `repos/<owner>/<name>.json` の中身から、偽のリポジトリを作る。
 *
 * 書いていない項目は、既定(権限は ADMIN、アーカイブなし、公開、CI は `SAFE_CI`)にする。
 * 知らない項目名があれば、例外を投げる。書き間違えが、安全な既定に黙って戻らないため。
 *
 * @param fullName リポジトリの `owner/name`。
 * @param saved 置き場のファイルの中身。ファイルがなければ undefined。
 * @returns 偽のリポジトリ。
 */
export function fakeRepository(
  fullName: string,
  saved: string | undefined,
): FakeRepository {
  const override = overrideSchema.parse(JSON.parse(saved ?? "{}"));
  return {
    fullName,
    viewerPermission: override.viewerPermission ?? "ADMIN",
    isArchived: override.isArchived ?? false,
    isPrivate: override.isPrivate ?? false,
    ci: {
      actionsEnabled: override.ci?.actionsEnabled ?? SAFE_CI.actionsEnabled,
      secrets: override.ci?.secrets ?? SAFE_CI.secrets,
      environments: override.ci?.environments ?? SAFE_CI.environments,
      tokenWrite: override.ci?.tokenWrite ?? SAFE_CI.tokenWrite,
      protectionRules: override.ci?.protectionRules ?? SAFE_CI.protectionRules,
      rulesets: override.ci?.rulesets ?? SAFE_CI.rulesets,
      workflows: override.ci?.workflows ?? SAFE_CI.workflows,
    },
  };
}

// origin の置き場の `<owner>/<name>.git` を、リポジトリとして読む。作りかけのフォルダ(`.work-*`)は飛ばす。
async function readRepositories(
  stateDir: string,
  originsDir: string,
): Promise<FakeRepository[]> {
  if (!existsSync(originsDir)) return [];
  const repositories: FakeRepository[] = [];
  for (const owner of await readdir(originsDir)) {
    if (owner.startsWith(".")) continue;
    for (const entry of await readdir(join(originsDir, owner))) {
      if (!entry.endsWith(".git")) continue;
      const fullName = `${owner}/${entry.slice(0, -".git".length)}`;
      const saved = await readText(repositoryOverridePath(stateDir, fullName));
      repositories.push(fakeRepository(fullName, saved));
    }
  }
  return repositories;
}

// 1回目の問い合わせの答えから、書き込みの直前の軽い問い合わせ(`HEAD_QUERY`)が頼む項目だけを残す。
// GitHub は、頼んでいない項目を返さないためである。
const metaHeadSchema = z.object({
  data: z.object({
    repository: z.object({
      pullRequest: z
        .object({ id: z.string(), headRefOid: z.string(), state: z.string() })
        .nullable(),
    }),
  }),
});

/**
 * PR の先頭を読む問い合わせ(`gh-comments.ts` の `HEAD_QUERY`)の答えを、1回目の問い合わせの答えから作る。
 *
 * @param meta `commentMetaAnswer` の答え。
 */
export function commentHeadAnswer(meta: Answer): Answer {
  return json(metaHeadSchema.parse(JSON.parse(meta.stdout)));
}

// 1回目の問い合わせに答える。PR のブランチの先頭は、origin のブランチから引く。引けなければ、PR が読めないものとして答える。
async function commentMeta(
  variables: Readonly<Record<string, string>>,
  stateDir: string,
  originsDir: string,
  gitPath: string,
): Promise<Answer> {
  const number = Number.parseInt(variables.number ?? "", 10);
  const branch = (await readText(join(stateDir, `pr-head-${number}`)))?.trim();
  let head: string | undefined;
  if (branch !== undefined && branch !== "") {
    const resolved = Bun.spawnSync(
      [
        gitPath,
        `--git-dir=${join(originsDir, `${variables.owner ?? ""}/${variables.name ?? ""}.git`)}`,
        "rev-parse",
        `refs/heads/${branch}`,
      ],
      { stdout: "pipe", stderr: "ignore" },
    );
    if (resolved.exitCode === 0) head = resolved.stdout.toString().trim();
  }
  const saved = await readText(commentsPath(stateDir, number));
  const savedState = await readText(join(stateDir, `pr-${number}`));
  const fullName =
    `${variables.owner ?? ""}/${variables.name ?? ""}`.toLowerCase();
  const placed = (await readPullRequestEntries(stateDir)).find(
    (entry) =>
      entry.repository.toLowerCase() === fullName && entry.number === number,
  );
  return commentMetaAnswer({
    number,
    head,
    // ブランチを引けるのは、偽の gh が作った PR で、ID は番号から決まる(会話へのコメントの宛先がそれを指す)。引けないのは、足した PR である。
    ...(placed === undefined || head !== undefined
      ? {}
      : { pullRequestId: placed.id }),
    state: pullRequestStateOf(savedState),
    file: saved === undefined ? undefined : parseCommentsFile(saved),
    reviews: (await readReviews(stateDir)).filter(
      (review) =>
        review.repository.toLowerCase() === fullName &&
        review.number === number,
    ),
    resolved: new Set(
      (await readResolvedThreads(stateDir)).map((entry) => entry.thread),
    ),
  });
}

// PR のブランチの先頭。PR の番号から、`pr create` が覚えたブランチを引き、origin から読む。引けなければ undefined。
// リポジトリは、PR の番号からは分からないので、origin の置き場のすべてのリポジトリを試す。
async function pullRequestHead(
  number: number,
  stateDir: string,
  originsDir: string,
  gitPath: string,
): Promise<string | undefined> {
  const branch = (await readText(join(stateDir, `pr-head-${number}`)))?.trim();
  if (branch === undefined || branch === "") return undefined;
  for (const repository of await readRepositories(stateDir, originsDir)) {
    const resolved = Bun.spawnSync(
      [
        gitPath,
        `--git-dir=${join(originsDir, `${repository.fullName}.git`)}`,
        "rev-parse",
        `refs/heads/${branch}`,
      ],
      { stdout: "pipe", stderr: "ignore" },
    );
    if (resolved.exitCode === 0) return resolved.stdout.toString().trim();
  }
  return undefined;
}

// 2回目の問い合わせに答える。ID は PR を示さないので、置き場のすべてのコメントのファイルから引く。
async function commentContent(
  ids: string,
  stateDir: string,
  originsDir: string,
  gitPath: string,
): Promise<Answer> {
  const sources: { file: FakeCommentsFile; head: string | undefined }[] = [];
  for (const name of await readdir(stateDir)) {
    const matched = /^comments-(\d+)\.json$/.exec(name);
    if (matched === null) continue;
    const saved = await readText(join(stateDir, name));
    if (saved === undefined) continue;
    sources.push({
      file: parseCommentsFile(saved),
      head: await pullRequestHead(
        Number.parseInt(matched[1] ?? "", 10),
        stateDir,
        originsDir,
        gitPath,
      ),
    });
  }
  const wanted = ids === "" ? [] : ids.split("\n");
  const base = commentContentAnswer(wanted, sources);
  // 返信は、コメントの置き場にない。引けなかったノードを、返信の置き場から引く。
  const replyFiles: FakeRepliesFile[] = [];
  for (const name of await readdir(stateDir)) {
    if (!/^replies-\d+\.json$/.test(name)) continue;
    const saved = await readText(join(stateDir, name));
    if (saved !== undefined) replyFiles.push(parseRepliesFile(saved));
  }
  if (replyFiles.length === 0) return base;
  const parsed = z
    .object({ data: z.object({ nodes: z.array(z.unknown()) }) })
    .parse(JSON.parse(base.stdout));
  return json({
    data: {
      nodes: parsed.data.nodes.map((node, index) =>
        node === null
          ? replyContentNode(wanted[index] ?? "", replyFiles)
          : node,
      ),
    },
  });
}

// 返信の印を読む問い合わせに答える。PR は、リポジトリの名前と番号で、置き場から引く。
async function replyScan(
  variables: Readonly<Record<string, string>>,
  stateDir: string,
): Promise<Answer> {
  const number = Number.parseInt(variables.number ?? "", 10);
  const fullName = `${variables.owner ?? ""}/${variables.name ?? ""}`;
  const entry = (await readPullRequestEntries(stateDir)).find(
    (candidate) =>
      candidate.repository.toLowerCase() === fullName.toLowerCase() &&
      candidate.number === number,
  );
  const saved = await readText(repliesPath(stateDir, number));
  return replyScanAnswer(
    entry,
    saved === undefined ? undefined : parseRepliesFile(saved),
    await readReviews(stateDir),
    new Set((await readResolvedThreads(stateDir)).map((entry) => entry.thread)),
  );
}

// 置き場のコメントのファイルから、PR の番号ごとのコメントの ID を集める。スレッドの ID から、PR の番号を引くため。
async function commentOwners(
  stateDir: string,
): Promise<ReadonlyMap<number, readonly string[]>> {
  const owners = new Map<number, readonly string[]>();
  for (const name of await readdir(stateDir)) {
    const matched = /^comments-(\d+)\.json$/.exec(name);
    if (matched === null) continue;
    const saved = await readText(join(stateDir, name));
    if (saved === undefined) continue;
    owners.set(
      Number.parseInt(matched[1] ?? "", 10),
      parseCommentsFile(saved).comments.map((comment) => comment.id),
    );
  }
  // ファクトリーが書いたレビューの行コメントも、レビューの PR のものとして足す。
  for (const review of await readReviews(stateDir)) {
    owners.set(review.number, [
      ...(owners.get(review.number) ?? []),
      ...review.comments.map((_, index) => reviewCommentId(review, index)),
    ]);
  }
  return owners;
}

// スレッドを解決した書き込みの置き場のファイル。
function resolvedThreadsPath(stateDir: string): string {
  return join(stateDir, "resolved-threads.jsonl");
}

const resolvedThreadSchema = z.object({
  number: z.number().int(),
  thread: z.string(),
});

// これまでに解決したスレッドを読む。置き場がなければ、空。
async function readResolvedThreads(
  stateDir: string,
): Promise<readonly z.infer<typeof resolvedThreadSchema>[]> {
  const saved = await readText(resolvedThreadsPath(stateDir));
  if (saved === undefined) return [];
  return saved
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => resolvedThreadSchema.parse(JSON.parse(line)));
}

// ファクトリーの書き込みを受ける。GitHub には書かず、本文を置き場の `posted.jsonl` に足し、書いたコメントの ID と URL を答える。
async function mutation(stateDir: string): Promise<Answer> {
  const parsed = parseMutation(await Bun.stdin.text());
  if (parsed?.kind === "close_issue") return issueClose(stateDir, parsed);
  // リアクションは、コメントを書かない。つけた宛先を、置き場に足す。
  if (parsed?.kind === "add_eyes") {
    const log = join(stateDir, "reactions.jsonl");
    await Bun.write(
      log,
      `${(await readText(log)) ?? ""}${JSON.stringify({ subject: parsed.subject })}\n`,
    );
    return mutationAnswer(parsed, { repository: "", number: 0 }, 0);
  }
  // 宛先が Issue のコメントは、Issue の ID(`I_`)で見分ける。PR の ID は `PR_<番号>` である。
  if (parsed?.kind === "add_comment" && parsed.subject.startsWith("I_")) {
    return issueComment(stateDir, parsed.subject, parsed.body);
  }
  const number =
    parsed === undefined
      ? undefined
      : mutationTarget(parsed, await commentOwners(stateDir));
  const repository =
    number === undefined
      ? undefined
      : (await readText(join(stateDir, `pr-repo-${number}`)))?.trim();
  // レビューを隠す書き込みは、レビューの ID だけを持つ。PR は引けないので、使わない。
  if (parsed?.kind === "hide_review") {
    return mutationAnswer(parsed, { repository: "", number: 0 }, 0);
  }
  // スレッドを解決する書き込みは、コメントを書かない。解決した印を、置き場に足す。
  // 宛先のリポジトリは使わない。足した PR(偽の gh が作っていない PR)にも、答える。
  if (parsed?.kind === "resolve_thread" && number !== undefined) {
    const log = resolvedThreadsPath(stateDir);
    await Bun.write(
      log,
      `${(await readText(log)) ?? ""}${JSON.stringify({ number, thread: parsed.thread })}\n`,
    );
    return mutationAnswer(parsed, { repository: repository ?? "", number }, 0);
  }
  if (
    parsed === undefined ||
    parsed.kind === "resolve_thread" ||
    number === undefined ||
    repository === undefined
  ) {
    return {
      exitCode: 2,
      stdout: "",
      stderr: "fake gh: unsupported mutation\n",
    };
  }
  const counter = join(stateDir, "posted-counter");
  const databaseId = Number.parseInt((await readText(counter)) ?? "0", 10) + 1;
  await Bun.write(counter, String(databaseId));
  const line = JSON.stringify({
    number,
    kind: parsed.kind,
    body: parsed.body,
  });
  const log = join(stateDir, "posted.jsonl");
  await Bun.write(log, `${(await readText(log)) ?? ""}${line}\n`);
  return mutationAnswer(parsed, { repository, number }, databaseId);
}

// 置き場の、すべてのリポジトリの Issue を読む。置き場がなければ、空。
async function readIssueEntries(
  stateDir: string,
): Promise<readonly FakeIssueEntry[]> {
  const root = join(stateDir, "issues");
  if (!existsSync(root)) return [];
  const entries: FakeIssueEntry[] = [];
  for (const name of await readdir(root, { recursive: true })) {
    if (!name.endsWith(".json")) continue;
    const saved = await readText(join(root, name));
    if (saved === undefined) continue;
    for (const issue of parseIssuesFile(saved).issues) {
      entries.push({
        id: issue.id,
        repository: name.slice(0, -".json".length),
        number: issue.number,
        state: issue.state ?? "OPEN",
        changes: issue.changes,
      });
    }
  }
  return entries;
}

// Issue を閉じる書き込みを受ける。GitHub には書かず、置き場の Issue を `CLOSED` にし、閉じた Issue を `issue-closures.jsonl` に足す。
// 閉じた Issue は、ラベルを付けた Issue の一覧から外れ、状態の問い合わせが `CLOSED` と答える。本物の GitHub と同じである。
async function issueClose(
  stateDir: string,
  mutation: Extract<FakeMutation, { readonly kind: "close_issue" }>,
): Promise<Answer> {
  const hit = (await readIssueEntries(stateDir)).find(
    (entry) => entry.id === mutation.issue,
  );
  const path =
    hit === undefined ? undefined : issuesPath(stateDir, hit.repository);
  const saved = path === undefined ? undefined : await readText(path);
  if (hit === undefined || path === undefined || saved === undefined) {
    return {
      exitCode: 2,
      stdout: "",
      stderr: "fake gh: unsupported mutation\n",
    };
  }
  const file = parseIssuesFile(saved);
  await Bun.write(
    path,
    `${JSON.stringify({
      issues: file.issues.map((issue) =>
        issue.id === mutation.issue ? { ...issue, state: "CLOSED" } : issue,
      ),
    })}\n`,
  );
  const log = join(stateDir, "issue-closures.jsonl");
  await Bun.write(
    log,
    `${(await readText(log)) ?? ""}${JSON.stringify({ repository: hit.repository, number: hit.number })}\n`,
  );
  return mutationAnswer(
    mutation,
    { repository: hit.repository, number: hit.number, issue: true },
    0,
  );
}

// Issue へのコメントを受ける。GitHub には書かず、本文を置き場の `issue-comments.jsonl` に足す。PR へのコメントの記録(`posted.jsonl`)とは分ける。
async function issueComment(
  stateDir: string,
  subject: string,
  body: string,
): Promise<Answer> {
  const hit = (await readIssueEntries(stateDir)).find(
    (entry) => entry.id === subject,
  );
  if (hit === undefined) {
    return {
      exitCode: 2,
      stdout: "",
      stderr: "fake gh: unsupported mutation\n",
    };
  }
  const counter = join(stateDir, "issue-comment-counter");
  const databaseId = Number.parseInt((await readText(counter)) ?? "0", 10) + 1;
  await Bun.write(counter, String(databaseId));
  const log = join(stateDir, "issue-comments.jsonl");
  await Bun.write(
    log,
    `${(await readText(log)) ?? ""}${JSON.stringify({ repository: hit.repository, number: hit.number, body })}\n`,
  );
  return mutationAnswer(
    { kind: "add_comment", subject, body },
    { repository: hit.repository, number: hit.number, issue: true },
    databaseId,
  );
}

// ラベルを付けた Issue の問い合わせに答える。Issue は、リポジトリごとの置き場のファイルから、ラベルは、置き場のラベルの一覧から引く。
async function issues(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
  stateDir: string,
  originsDir: string,
): Promise<Answer> {
  const repositories = await readRepositories(stateDir, originsDir);
  const { hit } = findByName(call, repositories);
  const saved =
    hit === undefined
      ? undefined
      : await readText(issuesPath(stateDir, hit.fullName));
  return issuesAnswer(
    call,
    repositories,
    saved === undefined ? undefined : parseIssuesFile(saved),
    hit !== undefined &&
      hasLabel(
        await readText(labelsPath(stateDir)),
        hit.fullName,
        call.variables.label ?? "",
      ),
  );
}

// 作ったレビューの置き場のファイル。
function reviewsPath(stateDir: string): string {
  return join(stateDir, "reviews.jsonl");
}

// これまでに作ったレビューを読む。置き場がなければ、空。
async function readReviews(stateDir: string): Promise<readonly FakeReview[]> {
  const saved = await readText(reviewsPath(stateDir));
  if (saved === undefined) return [];
  return saved
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => fakeReviewSchema.parse(JSON.parse(line)));
}

// 置き場の、すべてのリポジトリの PR を読む。置き場がなければ、空。
async function readPullRequestEntries(
  stateDir: string,
): Promise<readonly FakePullRequestEntry[]> {
  const root = join(stateDir, "pull-requests");
  if (!existsSync(root)) return [];
  const entries: FakePullRequestEntry[] = [];
  for (const name of await readdir(root, { recursive: true })) {
    if (!name.endsWith(".json")) continue;
    const saved = await readText(join(root, name));
    if (saved === undefined) continue;
    for (const pull of parsePullRequestsFile(saved).pullRequests) {
      entries.push({
        id: pull.id,
        repository: name.slice(0, -".json".length),
        number: pull.number,
        state: pull.state ?? "OPEN",
        authorId: pull.authorId ?? VIEWER_USER_ID,
        isCrossRepository: pull.isCrossRepository ?? false,
        headSha: pull.headSha,
        labeledAt: pull.labeledAt,
        files: pull.files ?? [],
        pendingReview: pull.pendingReview ?? false,
        discardsDrafts: pull.discardsDrafts ?? false,
        checks: pull.checks ?? "none",
      });
    }
  }
  return entries;
}

// ラベルを付けた PR の問い合わせに答える。PR は、リポジトリごとの置き場のファイルから、ラベルは、置き場のラベルの一覧から引く。
async function pullRequests(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
  stateDir: string,
  originsDir: string,
): Promise<Answer> {
  const repositories = await readRepositories(stateDir, originsDir);
  const { hit } = findByName(call, repositories);
  const saved =
    hit === undefined
      ? undefined
      : await readText(pullRequestsPath(stateDir, hit.fullName));
  return pullRequestsAnswer(
    call,
    repositories,
    saved === undefined ? undefined : parsePullRequestsFile(saved),
    hit !== undefined &&
      hasLabel(
        await readText(labelsPath(stateDir)),
        hit.fullName,
        call.variables.label ?? "",
      ),
  );
}

// 問い合わせた PR の番号ごとに、置き場の `pr-<番号>` の中身を読む。
async function readPullRequestStates(
  stateDir: string,
  call: Extract<GhCall, { readonly kind: "graphql" }>,
): Promise<Record<string, string | undefined>> {
  const numbers = Object.entries(call.variables)
    .filter(([key]) => /^n\d+$/.test(key))
    .map(([, number]) => number);
  return Object.fromEntries(
    await Promise.all(
      numbers.map(
        async (number) =>
          [number, await readText(join(stateDir, `pr-${number}`))] as const,
      ),
    ),
  );
}

// 偽の gh の置き場と、origin の置き場と、git の包みの場所。
type GraphqlContext = {
  readonly stateDir: string;
  readonly originsDir: string;
  readonly gitPath: string;
};

type GraphqlCall = Extract<GhCall, { readonly kind: "graphql" }>;

// `ids` 変数に改行でつないだ ID を、並びに戻す。
function idsOf(call: GraphqlCall): string[] {
  return (call.variables.ids ?? "").split("\n").filter((id) => id !== "");
}

/**
 * 読みの問い合わせの見分けと答えの表。`main` が、上から最初に当たったものの答えを使う。
 *
 * どの行も、サーバーの文との完全一致で見分けるので、1つの文は1つの行にしか当たらない。
 * どの行にも当たらない文は、`graphqlAnswer`(リポジトリの読み出し)が答える。
 * `main` とテストが、同じ表を使う。
 */
export const GRAPHQL_ROUTES: readonly {
  readonly name: string;
  readonly matches: (query: string) => boolean;
  readonly answer: (
    call: GraphqlCall,
    context: GraphqlContext,
  ) => Answer | Promise<Answer>;
}[] = [
  {
    name: "isPullRequestStateBatchQuery",
    matches: isPullRequestStateBatchQuery,
    answer: async (call, { stateDir }) =>
      pullRequestStateBatchAnswer(
        call,
        await readPullRequestStates(stateDir, call),
      ),
  },
  {
    name: "isMergeChecksQuery",
    matches: isMergeChecksQuery,
    answer: (call) => mergeChecksAnswer(call),
  },
  {
    name: "isDefaultBranchHeadQuery",
    matches: isDefaultBranchHeadQuery,
    answer: (call) => defaultBranchHeadAnswer(call),
  },
  {
    name: "isDefaultBranchCiQuery",
    matches: isDefaultBranchCiQuery,
    answer: () => defaultBranchCiAnswer(),
  },
  {
    name: "isViewerLoginQuery",
    matches: isViewerLoginQuery,
    answer: () => viewerLoginAnswer(),
  },
  {
    name: "isReplyScanQuery",
    matches: isReplyScanQuery,
    answer: (call, { stateDir }) => replyScan(call.variables, stateDir),
  },
  {
    name: "isViewerReviewsQuery",
    matches: isViewerReviewsQuery,
    answer: async (call, { stateDir }) =>
      viewerReviewsAnswer(
        call.variables.id ?? "",
        await readPullRequestEntries(stateDir),
        await readReviews(stateDir),
      ),
  },
  {
    name: "isPullRequestStatesQuery",
    matches: isPullRequestStatesQuery,
    answer: async (call, { stateDir }) =>
      pullRequestStatesAnswer(
        idsOf(call),
        await readPullRequestEntries(stateDir),
      ),
  },
  {
    name: "isPullRequestSnapshotQuery",
    matches: isPullRequestSnapshotQuery,
    answer: async (call, { stateDir }) =>
      pullRequestSnapshotAnswer(
        call.variables.id ?? "",
        await readPullRequestEntries(stateDir),
      ),
  },
  {
    name: "isPullRequestHeadChecksQuery",
    matches: isPullRequestHeadChecksQuery,
    answer: async (call, { stateDir }) =>
      pullRequestHeadChecksAnswer(
        call.variables.id ?? "",
        await readPullRequestEntries(stateDir),
        call.query === HEAD_CHECKS_QUERY,
      ),
  },
  {
    name: "isCiChecksQuery",
    matches: isCiChecksQuery,
    answer: async (call, { stateDir }) =>
      ciChecksAnswer(call, await readPullRequestEntries(stateDir)),
  },
  {
    name: "isPullRequestsQuery",
    matches: isPullRequestsQuery,
    answer: (call, { stateDir, originsDir }) =>
      pullRequests(call, stateDir, originsDir),
  },
  {
    name: "isIssueStatesQuery",
    matches: isIssueStatesQuery,
    answer: async (call, { stateDir }) =>
      issueStatesAnswer(idsOf(call), await readIssueEntries(stateDir)),
  },
  {
    name: "isIssueChangesQuery",
    matches: isIssueChangesQuery,
    answer: async (call, { stateDir }) =>
      issueChangesAnswer(idsOf(call), await readIssueEntries(stateDir)),
  },
  {
    name: "isIssueCommentBodiesQuery",
    matches: isIssueCommentBodiesQuery,
    answer: async (call, { stateDir }) =>
      issueCommentBodiesAnswer(idsOf(call), await readIssueEntries(stateDir)),
  },
  {
    name: "isCommentMetaQuery",
    matches: isCommentMetaQuery,
    answer: async (call, { stateDir, originsDir, gitPath }) => {
      const meta = await commentMeta(
        call.variables,
        stateDir,
        originsDir,
        gitPath,
      );
      return call.query === HEAD_QUERY ? commentHeadAnswer(meta) : meta;
    },
  },
  {
    name: "isCommentContentQuery",
    matches: isCommentContentQuery,
    answer: (call, { stateDir, originsDir, gitPath }) =>
      commentContent(call.variables.ids ?? "", stateDir, originsDir, gitPath),
  },
  {
    name: "isIssuesQuery",
    matches: isIssuesQuery,
    answer: (call, { stateDir, originsDir }) =>
      issues(call, stateDir, originsDir),
  },
];

/**
 * 呼び出しの記録を置くファイルの場所。偽の gh が受けた呼び出しを、受けた順に、1行ずつ足す。
 *
 * 行は `{"call": "<名前>"}`。読みの問い合わせの名前は、見分けた表(`GRAPHQL_ROUTES`)の行の名前で、
 * どの行にも当たらない問い合わせは `graphqlAnswer`、ほかの呼び出しは、`GhCall` の種類である。
 * e2e が、ある見張りの回が、いつ GitHub に問い合わせたかを確かめるために読む。
 *
 * @param stateDir 偽の gh の置き場。
 * @returns `<置き場>/calls.jsonl`。
 */
export function callLogPath(stateDir: string): string {
  return join(stateDir, "calls.jsonl");
}

// 呼び出しを1行足す。呼び出しは別のプロセスで重なるが、1行は短く、追記の書き込みは分かれない。
function recordCall(stateDir: string, name: string): void {
  appendFileSync(callLogPath(stateDir), `${JSON.stringify({ call: name })}\n`);
}

// 端末の制御文字を含む答えを、`--allow-escape-sequences` なしで求められたときの gh 2.108.0 の答え。本文は出さない。
const ESCAPES_REFUSED: Answer = {
  exitCode: 1,
  stdout: "",
  stderr:
    "the response contains terminal escape sequences; pass --allow-escape-sequences to output it anyway\n",
};

// `api --method GET` の答えを、パスの種類ごとの関数から引く。
async function restReadAnswer(
  call: Extract<GhCall, { readonly kind: "rest_read" }>,
  stateDir: string,
): Promise<Answer> {
  if (isRoleRead(call.path)) return roleAnswer();
  const entries = await readPullRequestEntries(stateDir);
  const answer =
    jobReadAnswer(call.path, entries) ??
    reviewReadAnswer(call, entries, await readReviews(stateDir));
  return call.allowsEscapes !== true && answer.stdout.includes("\u001b")
    ? ESCAPES_REFUSED
    : answer;
}

async function main(): Promise<number> {
  const [stateDir = "", originsDir = "", gitPath = "", ...args] =
    Bun.argv.slice(2);
  const call = parseGhCall(args);
  if (call.kind !== "graphql") recordCall(stateDir, call.kind);
  switch (call.kind) {
    case "graphql": {
      // 問い合わせは、サーバーの文と完全に同じものだけを見分ける。どの文も1つにしか当たらないので、表の順に意味はない。
      const route = GRAPHQL_ROUTES.find(({ matches }) => matches(call.query));
      recordCall(stateDir, route?.name ?? "graphqlAnswer");
      const context = { stateDir, originsDir, gitPath };
      const answer =
        route === undefined
          ? graphqlAnswer(call, await readRepositories(stateDir, originsDir))
          : await route.answer(call, context);
      process.stdout.write(answer.stdout);
      process.stderr.write(answer.stderr);
      return answer.exitCode;
    }
    case "rest_read": {
      const answer = await restReadAnswer(call, stateDir);
      process.stdout.write(answer.stdout);
      process.stderr.write(answer.stderr);
      return answer.exitCode;
    }
    case "rest_write": {
      const reviews = await readReviews(stateDir);
      const written = reviewWriteAnswer(
        call.path,
        await Bun.stdin.text(),
        await readPullRequestEntries(stateDir),
        FAKE_REVIEW_ID_BASE + reviews.length + 1,
      );
      if (written.review !== null) {
        const saved = (await readText(reviewsPath(stateDir))) ?? "";
        await Bun.write(
          reviewsPath(stateDir),
          `${saved}${JSON.stringify(written.review)}\n`,
        );
      }
      process.stdout.write(written.answer.stdout);
      process.stderr.write(written.answer.stderr);
      return written.answer.exitCode;
    }
    case "mutation": {
      const answer = await mutation(stateDir);
      process.stdout.write(answer.stdout);
      process.stderr.write(answer.stderr);
      return answer.exitCode;
    }
    case "rest": {
      const answer = restAnswer(
        call.path,
        await readRepositories(stateDir, originsDir),
      );
      process.stdout.write(answer.stdout);
      process.stderr.write(answer.stderr);
      return answer.exitCode;
    }
    case "repo_create": {
      const fullName = createdRepositoryName(call.argument);
      const taken = (await readRepositories(stateDir, originsDir)).some(
        (repository) =>
          repository.fullName.toLowerCase() === fullName.toLowerCase(),
      );
      if (!taken) {
        // 空の origin を置く。以降の問い合わせは、置き場の bare リポジトリを、リポジトリとして答える。
        // 既定のブランチは `main` で、利用者の git の設定を読まない git の包みが決める。新しいリポジトリは、非公開で作る。
        const bare = join(originsDir, `${fullName}.git`);
        mkdirSync(bare, { recursive: true });
        const initialised = Bun.spawnSync(
          [gitPath, "init", "--quiet", "--bare", "--initial-branch=main", bare],
          { stdout: "ignore", stderr: "pipe" },
        );
        if (initialised.exitCode !== 0) {
          console.error(
            `fake gh: could not create ${bare}: ${initialised.stderr.toString()}`,
          );
          return 1;
        }
        const override = repositoryOverridePath(stateDir, fullName);
        mkdirSync(dirname(override), { recursive: true });
        await Bun.write(override, JSON.stringify({ isPrivate: true }));
      }
      const answer = repositoryCreateAnswer(fullName, taken);
      process.stdout.write(answer.stdout);
      process.stderr.write(answer.stderr);
      return answer.exitCode;
    }
    case "label_create": {
      const saved = await readText(labelsPath(stateDir));
      const exists = hasLabel(saved, call.repository, call.name);
      if (!exists) {
        await Bun.write(
          labelsPath(stateDir),
          `${saved ?? ""}${labelRecord(call.repository, call.name)}`,
        );
      }
      const answer = labelCreateAnswer(exists, call.repository, call.name);
      process.stdout.write(answer.stdout);
      process.stderr.write(answer.stderr);
      return answer.exitCode;
    }
    case "auth_status":
      return 0;
    case "pr_create": {
      // 実行は1つずつ進むので、数を読んで書く間に、ほかの呼び出しは割り込まない。
      const counter = join(stateDir, "counter");
      const number = Number.parseInt((await readText(counter)) ?? "0", 10) + 1;
      // サーバーは、マージを取り込むときに、この参照を読んで人のコミットを数える。
      const wrote = Bun.spawnSync(
        [
          gitPath,
          `--git-dir=${join(originsDir, `${call.repository}.git`)}`,
          "update-ref",
          `refs/pull/${number}/head`,
          `refs/heads/${call.head}`,
        ],
        { stdout: "ignore", stderr: "pipe" },
      );
      if (wrote.exitCode !== 0) {
        console.error(
          `fake gh: could not write refs/pull/${number}/head: ${wrote.stderr.toString()}`,
        );
        return 1;
      }
      await Bun.write(counter, String(number));
      // コメントの問い合わせが、PR のブランチの先頭を引くために、ブランチの名前を覚える。
      await Bun.write(join(stateDir, `pr-head-${number}`), call.head);
      // 書き込みが、PR のリポジトリを引くために、リポジトリの名前を覚える。
      await Bun.write(join(stateDir, `pr-repo-${number}`), call.repository);
      console.log(pullRequestUrl(call.repository, number));
      return 0;
    }
    case "pr_view":
      console.log(
        stateJson(await readText(join(stateDir, `pr-${call.number}`))),
      );
      return 0;
    case "pr_close":
      // 閉じた後の `pr view` が `CLOSED` を答えるよう、置き場に書く。ブランチと参照は、本物の GitHub と同じく残す。
      await Bun.write(join(stateDir, `pr-${call.number}`), "CLOSED");
      return 0;
    case "unsupported":
      console.error(`fake gh: unsupported call: ${args.join(" ")}`);
      return 2;
  }
}

if (import.meta.main) process.exit(await main());
