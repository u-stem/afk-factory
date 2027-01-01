import { z } from "zod";

import type {
  FoundRepository,
  GithubAnswer,
  GithubRepositories,
  ViewerRepositories,
} from "@/server/application/ports/github-repositories";
import type { GithubRepository } from "@/server/domain/repository-access";
import { isFullName } from "@/server/domain/repository-name";
import { ghQueryEnv } from "@/server/infrastructure/gh/gh-env";
import {
  judgeGraphql,
  usesEnvToken,
} from "@/server/infrastructure/gh/gh-outcome";
import { privateTemp } from "@/server/infrastructure/private-temp";
import type { ProcessRegistry } from "@/server/infrastructure/process/process-registry";
import { runCommandResult } from "@/server/infrastructure/process/spawn-command";

// 1件のリポジトリで読む項目。owner の種類と、組織ならログインしているユーザーがメンバーかも読む。
const REPOSITORY_FIELDS =
  "id nameWithOwner isPrivate isArchived viewerPermission owner { __typename login ... on Organization { viewerIsAMember } }";

/**
 * ログインしているユーザーのリポジトリを、100件ずつ読む問い合わせ。
 *
 * ページは、前のページの `endCursor` を `$endCursor` に渡して送る。
 * `ownerAffiliations` の既定は `[OWNER, COLLABORATOR]` で、`affiliations` だけを指定すると組織のリポジトリが落ちることがある。
 * そのため、両方に同じ値を渡す(github.com/orgs/community/discussions/24861)。
 *
 * @public
 */
export const LIST_QUERY = `query($endCursor: String) { viewer { login repositories(first: 100, after: $endCursor, affiliations: [OWNER, ORGANIZATION_MEMBER], ownerAffiliations: [OWNER, ORGANIZATION_MEMBER]) { nodes { ${REPOSITORY_FIELDS} } pageInfo { hasNextPage endCursor } } } }`;

/**
 * リポジトリを ID で引く問い合わせ。
 *
 * ID がリポジトリ以外のものなら、`node` は空のオブジェクトになる。
 *
 * @public
 */
export const NODE_QUERY = `query($id: ID!) { viewer { login } node(id: $id) { ... on Repository { ${REPOSITORY_FIELDS} } } }`;

/**
 * リポジトリを名前で引く問い合わせ。
 *
 * GitHub は、改名や移動の前の名前でも、移った先を返す(`followRenames` の既定)。
 *
 * @public
 */
export const NAME_QUERY = `query($owner: String!, $name: String!) { viewer { login } repository(owner: $owner, name: $name) { ${REPOSITORY_FIELDS} } }`;

const ownerSchema = z.discriminatedUnion("__typename", [
  z.object({ __typename: z.literal("User"), login: z.string() }),
  z.object({
    __typename: z.literal("Organization"),
    login: z.string(),
    viewerIsAMember: z.boolean(),
  }),
]);

const repositorySchema = z
  .object({
    id: z.string().min(1),
    // 保存して画面に出し、複製と push に使う名前なので、git の層が断る名前はここで断る。
    nameWithOwner: z.string().refine(isFullName),
    isPrivate: z.boolean(),
    isArchived: z.boolean(),
    // GitHub App のトークンでは null になる。値は domain が push できるかで読む。
    viewerPermission: z.string().nullable(),
    owner: ownerSchema,
  })
  .transform((node): GithubRepository => ({
    githubId: node.id,
    fullName: node.nameWithOwner,
    isPrivate: node.isPrivate,
    isArchived: node.isArchived,
    permission: node.viewerPermission,
    owner:
      node.owner.__typename === "User"
        ? { kind: "user", login: node.owner.login }
        : {
            kind: "organization",
            login: node.owner.login,
            viewerIsMember: node.owner.viewerIsAMember,
          },
  }));

const viewerSchema = z.object({ login: z.string() });

// 一覧の1ページ。`nodes` には、読めないリポジトリ(組織に断られたものなど)の null が混ざることがある。
// 次のページがあるときだけ、カーソルを読む。次があるのにカーソルがなければ、形が違うものとして扱う。
const pageSchema = z.object({
  data: z.object({
    viewer: viewerSchema.extend({
      repositories: z.object({
        nodes: z.array(repositorySchema.nullable()),
        pageInfo: z.union([
          z.object({ hasNextPage: z.literal(true), endCursor: z.string() }),
          z.object({ hasNextPage: z.literal(false) }),
        ]),
      }),
    }),
  }),
});

const nodeSchema = z.object({
  data: z.object({
    viewer: viewerSchema,
    // リポジトリ以外の ID は、空のオブジェクトで返る。見つからないものとして扱う。
    node: z.union([
      repositorySchema,
      z.strictObject({}).transform(() => null),
      z.null(),
    ]),
  }),
});

const nameSchema = z.object({
  data: z.object({
    viewer: viewerSchema,
    repository: repositorySchema.nullable(),
  }),
});

// 1ページを読む。`next` は次のページのカーソルで、最後のページなら null。
function parsePage(body: unknown) {
  const parsed = pageSchema.safeParse(body);
  if (!parsed.success) return undefined;
  const { login, repositories } = parsed.data.data.viewer;
  return {
    viewerLogin: login,
    repositories: repositories.nodes.filter(
      (node): node is GithubRepository => node !== null,
    ),
    next: repositories.pageInfo.hasNextPage
      ? repositories.pageInfo.endCursor
      : null,
  };
}

function parseNode(body: unknown): FoundRepository | undefined {
  const parsed = nodeSchema.safeParse(body);
  return parsed.success
    ? {
        viewerLogin: parsed.data.data.viewer.login,
        repository: parsed.data.data.node,
      }
    : undefined;
}

function parseName(body: unknown): FoundRepository | undefined {
  const parsed = nameSchema.safeParse(body);
  return parsed.success
    ? {
        viewerLogin: parsed.data.data.viewer.login,
        repository: parsed.data.data.repository,
      }
    : undefined;
}

/**
 * `gh api graphql` で GitHub のリポジトリを問い合わせる `GithubRepositories` を作る。
 *
 * 認証は `gh` に任せる。変数は `-f` で文字列のまま渡す。`-F` は `@` で始まる値をファイルとして読むため。
 * 作業フォルダは、git の文脈のない一時フォルダにする。サーバーを起動したフォルダのリポジトリを、gh に読ませないため。
 * 読むだけの短い呼び出しなので、サーバーが止まっても止めずに、gh が自分で終わるのを待つ。
 * 一覧は、`--paginate` を使わず、1ページずつ gh を呼ぶ。gh の `--paginate` は、エラーのあるページで止まり、
 * 組織に断られた(`FORBIDDEN`)ページより後を読まないため。
 * 失敗の種類は `judgeGraphql` が決める。答えの形が読めなければ `gh_unexpected` にする。
 *
 * @param options `command` は実行する gh のパスか名前。
 *   `timeoutMs` は、ID か名前で1件を引くのを諦めるまでのミリ秒。
 *   `listTimeoutMs` は、候補の一覧を諦めるまでのミリ秒。すべてのページを合わせてこの時間に収める。
 *   `listPageCap` は、一覧で読むページの数の上限。達したら、読んだところまでを `truncated` として返す。
 *   どれも `main.ts` が既定を渡し、テストは偽の gh と短い時間や小さな上限を渡す。
 *   `registry` があれば、動いている gh を登録する。止めるときにまとめて止められ、更新の前の確かめが、動いている数に数える。
 * @returns 問い合わせの ports。
 */
export function createGhRepositories(options: {
  readonly command: string;
  readonly registry?: ProcessRegistry | undefined;
  readonly timeoutMs: number;
  readonly listTimeoutMs: number;
  readonly listPageCap: number;
}): GithubRepositories {
  async function query<T>(
    args: readonly string[],
    parse: (body: unknown) => T | undefined,
    timeoutMs: number,
  ): Promise<GithubAnswer<T>> {
    const env = ghQueryEnv(process.env);
    const answer = judgeGraphql(
      await runCommandResult([options.command, "api", "graphql", ...args], {
        cwd: privateTemp(),
        env,
        timeoutMs,
        registry: options.registry,
      }),
      usesEnvToken(env),
    );
    if (!answer.ok) return answer;
    const value = parse(answer.body);
    return value === undefined
      ? { ok: false, failure: "gh_unexpected" }
      : { ok: true, value };
  }

  async function listViewerRepositories(): Promise<
    GithubAnswer<ViewerRepositories>
  > {
    // すべてのページで、1つの締め切りを分け合う。残りが尽きたら、gh を起動せずに時間切れにする。
    const deadline = performance.now() + options.listTimeoutMs;
    const repositories: GithubRepository[] = [];
    let cursor: string | null = null;
    for (let page = 1; ; page += 1) {
      const after: string[] =
        cursor === null ? [] : ["-f", `endCursor=${cursor}`];
      const remainingMs = deadline - performance.now();
      if (remainingMs <= 0) return { ok: false, failure: "gh_timeout" };
      const answer = await query(
        ["-f", `query=${LIST_QUERY}`, ...after],
        parsePage,
        remainingMs,
      );
      if (!answer.ok) return answer;
      repositories.push(...answer.value.repositories);
      const { viewerLogin, next } = answer.value;
      if (next === null) {
        return {
          ok: true,
          value: { viewerLogin, repositories, truncated: false },
        };
      }
      // 上限が 1 より小さくても、最初のページで止める。
      if (page >= options.listPageCap) {
        return {
          ok: true,
          value: { viewerLogin, repositories, truncated: true },
        };
      }
      cursor = next;
    }
  }

  return {
    listViewerRepositories,
    findById: (githubId) =>
      query(
        ["-f", `query=${NODE_QUERY}`, "-f", `id=${githubId}`],
        parseNode,
        options.timeoutMs,
      ),
    findByName: (fullName) => {
      // 名前は、保存した正式な表記(`owner/name`)だけが来る。
      const slash = fullName.indexOf("/");
      const owner = fullName.slice(0, slash);
      const name = fullName.slice(slash + 1);
      return query(
        [
          "-f",
          `query=${NAME_QUERY}`,
          "-f",
          `owner=${owner}`,
          "-f",
          `name=${name}`,
        ],
        parseName,
        options.timeoutMs,
      );
    },
  };
}
