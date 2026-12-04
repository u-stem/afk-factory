/**
 * ui-check が PATH の先頭に置く、偽の gh。GitHub には出ない。
 *
 * `fakes.ts` が書き出すシェルの包みから、`bun fake-gh.ts <置き場> <origin の置き場> <gh の引数>` で動く。
 * 置き場には、PR の番号の数(`counter`)と、PR の状態(`pr-<番号>` の中身が `MERGED` か `CLOSED`)を置く。
 * リポジトリの権限、アーカイブ、非公開は、置き場の `repos/<owner>/<name>.json` で変えられる。
 * `api graphql` には、origin の置き場にある bare リポジトリ(`<owner>/<name>.git`)だけを、リポジトリとして答える。
 * サーバーの `infrastructure/gh/` が渡す引数だけをまねる。ほかの呼び出しは、気づけるように標準エラーに出して 2 で終わる。
 */

import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

type GhCall =
  | {
      readonly kind: "graphql";
      readonly query: string;
      readonly variables: Readonly<Record<string, string>>;
    }
  | { readonly kind: "auth_status" }
  | { readonly kind: "repo_view"; readonly reference: string }
  | { readonly kind: "pr_create"; readonly repository: string }
  | { readonly kind: "pr_view"; readonly number: number }
  | { readonly kind: "unsupported" };

const UNSUPPORTED: GhCall = { kind: "unsupported" };

// `-R` の値。なければ undefined。
function repositoryOption(args: readonly string[]): string | undefined {
  const index = args.indexOf("-R");
  return index === -1 ? undefined : args[index + 1];
}

// `api graphql` の後ろの引数を読む。`-f key=value` の `query` を問い合わせの文に、ほかを変数にする。`-f` でない引数は読み飛ばす。
function parseGraphql(rest: readonly string[]): GhCall {
  let query: string | undefined;
  const variables: Record<string, string> = {};
  for (let index = 0; index < rest.length; index += 1) {
    if (rest[index] !== "-f") continue;
    index += 1;
    const field = rest[index] ?? "";
    const equals = field.indexOf("=");
    if (equals === -1) return UNSUPPORTED;
    const key = field.slice(0, equals);
    const value = field.slice(equals + 1);
    if (key === "query") query = value;
    else variables[key] = value;
  }
  return query === undefined
    ? UNSUPPORTED
    : { kind: "graphql", query, variables };
}

/**
 * gh の引数を読む。
 *
 * @param args コマンドの名前を除いた引数。
 * @returns まねる呼び出し。`repo view` は最後の引数を、`pr create` は `-R` の値を、`pr view` は番号を、`api graphql` は問い合わせの文と変数を持つ。
 *   まねない呼び出し(`pr list` など)は `unsupported`。
 */
export function parseGhCall(args: readonly string[]): GhCall {
  const [command, subcommand, first] = args;
  const pair = `${command ?? ""} ${subcommand ?? ""}`;
  if (pair === "api graphql") return parseGraphql(args.slice(2));
  if (pair === "auth status") return { kind: "auth_status" };
  if (pair === "repo view") {
    const reference = args.at(-1);
    return args.length > 2 && reference !== undefined
      ? { kind: "repo_view", reference }
      : UNSUPPORTED;
  }
  if (pair === "pr create") {
    const repository = repositoryOption(args);
    return repository === undefined
      ? UNSUPPORTED
      : { kind: "pr_create", repository };
  }
  if (pair === "pr view" && first !== undefined && /^\d+$/.test(first)) {
    return { kind: "pr_view", number: Number.parseInt(first, 10) };
  }
  return UNSUPPORTED;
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
 * `gh pr view --json state` の出力を作る。
 *
 * @param saved 置き場の `pr-<番号>` の中身。なければ undefined。
 * @returns `MERGED` か `CLOSED` が書かれていればその状態、ほかは `OPEN`。
 */
export function stateJson(saved: string | undefined): string {
  const word = saved?.trim();
  const state = word === "MERGED" || word === "CLOSED" ? word : "OPEN";
  return JSON.stringify({ state });
}

/** 偽の gh がログインしているとして答える、ユーザーの名前。ほかの owner は、メンバーの組織として答える。 */
export const VIEWER_LOGIN = "kumo-labs";

/** 偽の gh が答える、1つのリポジトリ。 */
export type FakeRepository = {
  readonly fullName: string;
  readonly viewerPermission: string;
  readonly isArchived: boolean;
  readonly isPrivate: boolean;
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

/**
 * `gh api graphql` の答えを作る。一覧、ID で引く、名前で引くの3つの問い合わせをまねる。
 *
 * 一覧は、すべてのリポジトリを1ページで返す。次のページはない。名前は、大文字と小文字を区別せずに引く。
 *
 * @param call 読んだ `api graphql` の呼び出し。
 * @param repositories 答えるリポジトリ。
 * @returns gh の終了コード、標準出力、標準エラー。知らない問い合わせは 2 で終わる。
 */
export function graphqlAnswer(
  call: Extract<GhCall, { readonly kind: "graphql" }>,
  repositories: readonly FakeRepository[],
): Answer {
  if (call.query.includes("repositories(")) {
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
  if (call.query.includes("node(")) {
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
  if (call.query.includes("repository(")) {
    const wanted = `${call.variables.owner ?? ""}/${call.variables.name ?? ""}`;
    const hit = repositories.find(
      (repository) =>
        repository.fullName.toLowerCase() === wanted.toLowerCase(),
    );
    return hit === undefined
      ? notFound(
          "repository",
          `Could not resolve to a Repository with the name '${wanted}'.`,
        )
      : found("repository", hit);
  }
  return {
    exitCode: 2,
    stdout: "",
    stderr: `fake gh: unsupported query: ${call.query}\n`,
  };
}

async function readText(path: string): Promise<string | undefined> {
  return existsSync(path) ? Bun.file(path).text() : undefined;
}

// 置き場のファイルの形。省いた項目は、既定(ADMIN、アーカイブなし、公開)のままにする。
const overrideSchema = z.object({
  viewerPermission: z.string().optional(),
  isArchived: z.boolean().optional(),
  isPrivate: z.boolean().optional(),
});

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
      const override = overrideSchema.parse(JSON.parse(saved ?? "{}"));
      repositories.push({
        fullName,
        viewerPermission: override.viewerPermission ?? "ADMIN",
        isArchived: override.isArchived ?? false,
        isPrivate: override.isPrivate ?? false,
      });
    }
  }
  return repositories;
}

async function main(): Promise<number> {
  const [stateDir = "", originsDir = "", ...args] = Bun.argv.slice(2);
  const call = parseGhCall(args);
  switch (call.kind) {
    case "graphql": {
      const answer = graphqlAnswer(
        call,
        await readRepositories(stateDir, originsDir),
      );
      process.stdout.write(answer.stdout);
      process.stderr.write(answer.stderr);
      return answer.exitCode;
    }
    case "auth_status":
      return 0;
    case "repo_view":
      // フォークではないものとして、受け取った表記をそのまま正式な表記として返す。
      console.log(
        JSON.stringify({
          isFork: false,
          nameWithOwner: call.reference,
          parent: null,
        }),
      );
      return 0;
    case "pr_create": {
      // 実行は1つずつ進むので、数を読んで書く間に、ほかの呼び出しは割り込まない。
      const counter = join(stateDir, "counter");
      const number = Number.parseInt((await readText(counter)) ?? "0", 10) + 1;
      await Bun.write(counter, String(number));
      console.log(pullRequestUrl(call.repository, number));
      return 0;
    }
    case "pr_view":
      console.log(
        stateJson(await readText(join(stateDir, `pr-${call.number}`))),
      );
      return 0;
    case "unsupported":
      console.error(`fake gh: unsupported call: ${args.join(" ")}`);
      return 2;
  }
}

if (import.meta.main) process.exit(await main());
