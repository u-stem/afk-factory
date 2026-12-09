import { z } from "zod";

import type { GithubAnswer } from "@/server/application/ports/github-repositories";
import {
  UNREADABLE,
  WORKFLOW_DIR,
  type WorkflowRead,
} from "@/server/domain/ci-exposure";
import type { GraphqlCall } from "@/server/infrastructure/gh/gh-outcome";

/** ワークフローの1つのファイルの大きさの上限(バイト)。超えたファイルは、中身を読まずに、読めなかったものにする。 */
export const MAX_WORKFLOW_BYTES = 512 * 1024;

/** 読むワークフローのファイルの数の上限。超えたら、中身を読まずに、フォルダごと読めなかったものにする。 */
export const MAX_WORKFLOW_FILES = 100;

// 1回の問い合わせで中身を読むファイルの数。1つのリポジトリの重い答えで、問い合わせが長引かないため。
const CONTENT_BATCH = 20;

// 木の項目の mode のうち、シンボリックリンク(8進の 120000)。GraphQL は10進の整数で返す。
const SYMLINK_MODE = 0o120000;

// GitHub がワークフローとして扱う名前。大文字と小文字は区別せず、当たりうる側に倒す。
const WORKFLOW_NAME = /\.ya?ml$/i;

// 誤りでも、読めなかったものとして読む種類。権限がない、見つからない、資源の上限。回数の上限と通信の誤りは失敗のまま。
const ANSWER_TYPE_LIST = [
  "FORBIDDEN",
  "NOT_FOUND",
  "MAX_NODE_LIMIT_EXCEEDED",
  "RESOURCE_LIMITS_EXCEEDED",
] as const;
const ANSWER_TYPES: ReadonlySet<string> = new Set(ANSWER_TYPE_LIST);

// ワークフローのフォルダの、直下の項目の名前、種類、mode、大きさ、バイナリかを読む。中身は読まない。
const TREE_ENTRIES =
  "... on Tree { entries { name type mode object { ... on Blob { oid byteSize isBinary } } } }";

// 既定のブランチ(`HEAD`)のフォルダを読む。
const ENTRIES_QUERY = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { object(expression: "HEAD:${WORKFLOW_DIR}") { ${TREE_ENTRIES} } } }`;

// 指定したコミットのフォルダを読む。コミットは、問い合わせの文に埋め込まず、変数で渡す。
// `revision` は、コミットがあるかの確かめである。コミットがなくても、フォルダの `object` は null になり、フォルダがないことと見分けられないため。
const ENTRIES_AT_QUERY = `query($owner: String!, $name: String!, $expression: String!, $revision: String!) { repository(owner: $owner, name: $name) { revision: object(expression: $revision) { oid } object(expression: $expression) { ${TREE_ENTRIES} } } }`;

// 読めるコミットの形。小文字の16進数の40桁か64桁(SHA-1 と SHA-256)。
const COMMIT_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

// 誤りがすべて答えとして読む種類なら、`data` が残っていても読めなかったものにする。一部しか読めていない恐れがあるため。
const refusedSchema = z.object({
  errors: z.array(z.object({ type: z.enum(ANSWER_TYPE_LIST) })).min(1),
});

const noErrors = z.array(z.unknown()).max(0).optional();

const entrySchema = z.object({
  name: z.string(),
  type: z.string(),
  mode: z.number(),
  object: z
    .object({
      oid: z.string().optional(),
      byteSize: z.number().optional(),
      isBinary: z.boolean().nullable().optional(),
    })
    .nullable(),
});

type Entry = z.infer<typeof entrySchema>;

// フォルダがなければ(`object` が null)、ワークフローはない。フォルダでなければ(`entries` がない。ファイルやシンボリックリンク)、読めなかったものにする。
// リポジトリが null なら、読めなかったものにする。
const entriesSchema = z.union([
  refusedSchema.transform((): typeof UNREADABLE => UNREADABLE),
  z
    .object({
      errors: noErrors,
      data: z.object({
        repository: z
          .object({
            // コミットを指定したときだけ、答えに含まれる。null なら、コミットがない。
            revision: z.object({ oid: z.string() }).nullable().optional(),
            object: z
              .object({ entries: z.array(entrySchema).optional() })
              .nullable(),
          })
          .nullable(),
      }),
    })
    .transform(({ data }): readonly Entry[] | typeof UNREADABLE =>
      data.repository === null || data.repository.revision === null
        ? UNREADABLE
        : data.repository.object === null
          ? []
          : (data.repository.object.entries ?? UNREADABLE),
    ),
]);

const blobSchema = z
  .object({
    text: z.string().nullable().optional(),
    isTruncated: z.boolean().optional(),
  })
  .nullable();

type Blob = z.infer<typeof blobSchema>;

const contentsSchema = z.union([
  refusedSchema.transform((): typeof UNREADABLE => UNREADABLE),
  z
    .object({
      errors: noErrors,
      data: z.object({
        repository: z.record(z.string(), blobSchema).nullable(),
      }),
    })
    .transform(
      ({ data }): Readonly<Record<string, Blob>> | typeof UNREADABLE =>
        data.repository ?? UNREADABLE,
    ),
]);

// `on` の形。文字列、文字列の一覧、表のどれか。表の値は辿らない(循環するエイリアスがありうるため)。
const onSchema = z.union([
  z.string(),
  z.array(z.string()),
  z.record(z.string(), z.unknown()),
]);

// 読む項目。読めないと分かった項目は、パスだけを持つ。
type Planned =
  | { readonly kind: "read"; readonly path: string; readonly oid: string }
  | { readonly kind: "unreadable"; readonly path: string };

/** ワークフローのファイルの中身から読んだ、きっかけと書き込みの権限。 */
type ParsedWorkflow = {
  readonly triggers: readonly string[];
  readonly writePermissions: readonly string[];
};

// 表か。値は辿らない(循環するエイリアスがありうるため)。
// zod の record は `__proto__` の鍵を落とすので、権限を読む表には使わない。
function isTable(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// 鍵が、大文字と小文字だけ違う `name` か。GitHub が受け付けるかは分からないので、読めなかったものにして、安全側に倒す。
function isCaseVariant(key: string, name: string): boolean {
  return key !== name && key.toLowerCase() === name;
}

// 1か所の `permissions` から、書き込みを許した権限の名前を読む。
// 値は、大文字と小文字を区別せずに照らす。
// 文字列は、`write-all` だけが書き込み。名前は `write-all` にそろえる。ほかの文字列(`read-all` など)は書き込みでない。
// 表は、値が `write` の鍵が書き込み。値が文字列でない、鍵が空のときは、読めなかったものにする。
function writePermissionsOf(
  permissions: unknown,
): readonly string[] | typeof UNREADABLE {
  if (typeof permissions === "string") {
    return permissions.toLowerCase() === "write-all" ? ["write-all"] : [];
  }
  if (!isTable(permissions)) return UNREADABLE;
  const names: string[] = [];
  for (const [scope, level] of Object.entries(permissions)) {
    if (scope === "" || typeof level !== "string") return UNREADABLE;
    if (level.toLowerCase() === "write") names.push(scope);
  }
  return names;
}

// 表の、鍵が `name` の値。あれば1つ、なければ空。
function ownValues(table: Readonly<Record<string, unknown>>, name: string) {
  return Object.hasOwn(table, name) ? [table[name]] : [];
}

// 最上位と、各ジョブの `permissions` を読み、重複を除いて、現れた順に並べる。ジョブの `if` と、ジョブが上書きした後の権限は見ない。
function collectWritePermissions(
  root: Readonly<Record<string, unknown>>,
): readonly string[] | typeof UNREADABLE {
  const rootKeys = Object.keys(root);
  if (
    rootKeys.some(
      (key) => isCaseVariant(key, "permissions") || isCaseVariant(key, "jobs"),
    )
  ) {
    return UNREADABLE;
  }
  const places = ownValues(root, "permissions");
  for (const jobs of ownValues(root, "jobs")) {
    if (!isTable(jobs)) return UNREADABLE;
    for (const job of Object.values(jobs)) {
      if (!isTable(job)) return UNREADABLE;
      if (Object.keys(job).some((key) => isCaseVariant(key, "permissions"))) {
        return UNREADABLE;
      }
      places.push(...ownValues(job, "permissions"));
    }
  }
  const names = new Set<string>();
  for (const place of places) {
    const read = writePermissionsOf(place);
    if (read === UNREADABLE) return UNREADABLE;
    for (const name of read) names.add(name);
  }
  return [...names];
}

/**
 * ワークフローのファイルの中身から、`on` に書かれたきっかけの名前と、書き込みを許した権限の名前を読む。
 *
 * `Bun.YAML.parse` で1回だけ読む。全体を辿る処理、`JSON.stringify`、全体を検証する zod は使わない。循環するエイリアスがありうるため。
 * 最上位の `on`、`permissions`、`jobs`、各ジョブの `permissions` だけを、決まった深さで見る。
 * 権限は、最上位と全ジョブの和にする。重複は除き、最上位、ジョブの順に、現れた順に並べる。
 * ジョブの `if`、きっかけの絞り込み(`branches` など)、`uses` で呼ぶ再利用ワークフローは見ない。
 * 読めない YAML、最上位が表でないもの(配列、文字列、null。複数の文書も配列で返る)、`on` が文字列、文字列の一覧、表のどれでもないものは、読めなかったものにする。
 * `permissions` が文字列でも表でもない(空の `permissions:` の null も含む)、権限の値が文字列でない、権限の鍵が空、`jobs` が表でない、ジョブが表でないときも、読めなかったものにする。
 * 最上位の `permissions` と `jobs`、ジョブの `permissions` は、大文字と小文字だけ違う鍵(`Permissions` など)があれば、読めなかったものにする。
 * 権限の値(`write`、`write-all`)は、大文字と小文字を区別せずに照らす。
 * `jobs` がなければ、ジョブはないものとして読む。
 *
 * @param text ワークフローのファイルの中身。
 * @returns きっかけの名前(`on` が表なら鍵の並び)と、書き込みを許した権限の名前。読めなければ `UNREADABLE`。
 */
export function parseWorkflow(
  text: string,
): ParsedWorkflow | typeof UNREADABLE {
  let document: unknown;
  try {
    document = Bun.YAML.parse(text);
  } catch {
    return UNREADABLE;
  }
  if (!isTable(document) || !("on" in document)) return UNREADABLE;
  const on = onSchema.safeParse(document.on);
  if (!on.success) return UNREADABLE;
  const writePermissions = collectWritePermissions(document);
  if (writePermissions === UNREADABLE) return UNREADABLE;
  const triggers =
    typeof on.data === "string"
      ? [on.data]
      : Array.isArray(on.data)
        ? on.data
        : Object.keys(on.data);
  return { triggers, writePermissions };
}

// 項目を、読むものか、読めないものか、ワークフローでないもの(undefined)に分ける。
function plan(entry: Entry): Planned | undefined {
  if (entry.type === "tree" || !WORKFLOW_NAME.test(entry.name)) {
    return undefined;
  }
  const path = `${WORKFLOW_DIR}/${entry.name}`;
  const blob = entry.object;
  if (
    entry.type !== "blob" ||
    entry.mode === SYMLINK_MODE ||
    blob?.oid === undefined ||
    blob.byteSize === undefined ||
    blob.byteSize > MAX_WORKFLOW_BYTES ||
    blob.isBinary !== false
  ) {
    return { kind: "unreadable", path };
  }
  return { kind: "read", path, oid: blob.oid };
}

// 読む項目の数だけ、ID の変数と別名を並べた問い合わせ。ID は変数で渡し、問い合わせの文に埋め込まない。
function contentsQuery(count: number): string {
  const indexes = Array.from({ length: count }, (_, index) => index);
  const params = indexes.map((index) => `$o${index}: GitObjectID!`).join(", ");
  const fields = indexes
    .map(
      (index) =>
        `f${index}: object(oid: $o${index}) { ... on Blob { text isTruncated } }`,
    )
    .join(" ");
  return `query($owner: String!, $name: String!, ${params}) { repository(owner: $owner, name: $name) { ${fields} } }`;
}

function unreadableRead(path: string): WorkflowRead {
  return { path, triggers: UNREADABLE };
}

// 1回の問い合わせで、読める項目の中身を読み、きっかけと権限を読む。読めない項目は、問い合わせずに読めなかったものにする。
// 答えは、項目の並びのまま返す。別名の番号は、読める項目の中での順にする。
async function readBatch(
  graphql: GraphqlCall,
  repository: Readonly<Record<string, string>>,
  chunk: readonly Planned[],
): Promise<GithubAnswer<readonly WorkflowRead[]>> {
  const reads = chunk.flatMap((item) => (item.kind === "read" ? [item] : []));
  if (reads.length === 0) {
    return {
      ok: true,
      value: chunk.map((item) => unreadableRead(item.path)),
    };
  }
  const variables = {
    ...repository,
    ...Object.fromEntries(reads.map((item, index) => [`o${index}`, item.oid])),
  };
  const answer = await graphql(
    contentsQuery(reads.length),
    variables,
    ANSWER_TYPES,
  );
  if (!answer.ok) return answer;
  const parsed = contentsSchema.safeParse(answer.body);
  if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
  const blobs = parsed.data;
  return {
    ok: true,
    value: chunk.map((item): WorkflowRead => {
      if (item.kind === "unreadable" || blobs === UNREADABLE) {
        return unreadableRead(item.path);
      }
      const blob = blobs[`f${reads.indexOf(item)}`];
      const text = blob?.text;
      if (text == null || blob?.isTruncated !== false) {
        return unreadableRead(item.path);
      }
      const parsed = parseWorkflow(text);
      return parsed === UNREADABLE
        ? unreadableRead(item.path)
        : { path: item.path, ...parsed };
    }),
  };
}

/**
 * 既定のブランチか、指定したコミットの、ワークフローのフォルダの直下の `*.yml` と `*.yaml` を読み、きっかけと書き込みの権限を読む。
 *
 * 1つのリポジトリの重い答えで、ファクトリー全体を止めないため、読み方を2回に分ける。
 * 1回目で、名前、種類、mode、大きさ、バイナリかを読む。2回目で、項目を 20 ずつに区切り、区切りの中の 512 KiB 以下の読めるファイルの中身だけを読む。
 * 512 KiB を超える、バイナリ(分からないときも)、シンボリックリンク、ファイルでない、中身が切れているか null のファイルは、読めなかったものにする。
 * 下の階層は読まない。GitHub は直下のファイルだけをワークフローとして扱うため。
 * フォルダがファイルやシンボリックリンクなら、フォルダごと読めなかったものにする。ファイルが `MAX_WORKFLOW_FILES` を超えるときも同じ。
 * GraphQL の誤りが、すべて権限、見つからない、資源の上限のどれかなら、読めなかったものにする。
 *
 * `commit` を渡すと、既定のブランチの代わりに、そのコミットのフォルダを読む。
 * コミットは、小文字の16進数の40桁か64桁だけを通し、変数で渡す。形が違うか、GitHub にそのコミットがなければ、フォルダごと読めなかったものにする。
 *
 * @param fullName `owner/name`。保存した正式な表記だけが来る。
 * @param graphql 1回の GraphQL の問い合わせ。
 * @param commit 読むコミット。省くと、既定のブランチ。
 * @returns ファイルごとのきっかけと権限(フォルダの項目の順)、フォルダごと読めなければ `UNREADABLE`、問い合わせられなければ失敗の種類。
 */
export async function readWorkflows(
  fullName: string,
  graphql: GraphqlCall,
  commit?: string,
): Promise<GithubAnswer<readonly WorkflowRead[] | typeof UNREADABLE>> {
  const slash = fullName.indexOf("/");
  const repository = {
    owner: fullName.slice(0, slash),
    name: fullName.slice(slash + 1),
  };
  if (commit !== undefined && !COMMIT_SHA.test(commit)) {
    return { ok: true, value: UNREADABLE };
  }
  const listed =
    commit === undefined
      ? await graphql(ENTRIES_QUERY, repository, ANSWER_TYPES)
      : await graphql(
          ENTRIES_AT_QUERY,
          {
            ...repository,
            expression: `${commit}:${WORKFLOW_DIR}`,
            revision: commit,
          },
          ANSWER_TYPES,
        );
  if (!listed.ok) return listed;
  const parsed = entriesSchema.safeParse(listed.body);
  if (!parsed.success) return { ok: false, failure: "gh_unexpected" };
  if (parsed.data === UNREADABLE) return { ok: true, value: UNREADABLE };
  const planned = parsed.data.flatMap((entry) => {
    const item = plan(entry);
    return item === undefined ? [] : [item];
  });
  if (planned.length > MAX_WORKFLOW_FILES)
    return { ok: true, value: UNREADABLE };
  // 読めない項目も同じ区切りに入れ、項目の並びのまま答える。区切りの中の読める項目だけを問い合わせる。
  const workflows: WorkflowRead[] = [];
  for (let start = 0; start < planned.length; start += CONTENT_BATCH) {
    const read = await readBatch(
      graphql,
      repository,
      planned.slice(start, start + CONTENT_BATCH),
    );
    if (!read.ok) return read;
    workflows.push(...read.value);
  }
  return { ok: true, value: workflows };
}
