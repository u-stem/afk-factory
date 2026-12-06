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

// 既定のブランチ(`HEAD`)のワークフローのフォルダの、直下の項目の名前、種類、mode、大きさ、バイナリかを読む。中身は読まない。
const ENTRIES_QUERY = `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { object(expression: "HEAD:${WORKFLOW_DIR}") { ... on Tree { entries { name type mode object { ... on Blob { oid byteSize isBinary } } } } } } }`;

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
            object: z
              .object({ entries: z.array(entrySchema).optional() })
              .nullable(),
          })
          .nullable(),
      }),
    })
    .transform(({ data }): readonly Entry[] | typeof UNREADABLE =>
      data.repository === null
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

/**
 * ワークフローのファイルの中身から、`on` に書かれたきっかけの名前を読む。
 *
 * `Bun.YAML.parse` で読み、`on` だけを見る。全体を辿る処理、`JSON.stringify`、全体を検証する zod は使わない。循環するエイリアスがありうるため。
 * 読めない YAML、最上位が表でないもの(配列、文字列、null。複数の文書も配列で返る)、`on` が文字列、文字列の一覧、表のどれでもないものは、読めなかったものにする。
 *
 * @param text ワークフローのファイルの中身。
 * @returns きっかけの名前。表なら鍵の並び。読めなければ `UNREADABLE`。
 */
export function workflowTriggers(
  text: string,
): readonly string[] | typeof UNREADABLE {
  let document: unknown;
  try {
    document = Bun.YAML.parse(text);
  } catch {
    return UNREADABLE;
  }
  if (
    typeof document !== "object" ||
    document === null ||
    Array.isArray(document) ||
    !("on" in document)
  ) {
    return UNREADABLE;
  }
  const on = onSchema.safeParse(document.on);
  if (!on.success) return UNREADABLE;
  if (typeof on.data === "string") return [on.data];
  return Array.isArray(on.data) ? on.data : Object.keys(on.data);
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

// 1回の問い合わせで、読める項目の中身を読み、きっかけを読む。読めない項目は、問い合わせずに読めなかったものにする。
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
      value: chunk.map((item) => ({ path: item.path, triggers: UNREADABLE })),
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
        return { path: item.path, triggers: UNREADABLE };
      }
      const blob = blobs[`f${reads.indexOf(item)}`];
      const text = blob?.text;
      return {
        path: item.path,
        triggers:
          text == null || blob?.isTruncated !== false
            ? UNREADABLE
            : workflowTriggers(text),
      };
    }),
  };
}

/**
 * 既定のブランチの、ワークフローのフォルダの直下の `*.yml` と `*.yaml` を読み、きっかけを読む。
 *
 * 1つのリポジトリの重い答えで、ファクトリー全体を止めないため、読み方を2回に分ける。
 * 1回目で、名前、種類、mode、大きさ、バイナリかを読む。2回目で、項目を 20 ずつに区切り、区切りの中の 512 KiB 以下の読めるファイルの中身だけを読む。
 * 512 KiB を超える、バイナリ(分からないときも)、シンボリックリンク、ファイルでない、中身が切れているか null のファイルは、読めなかったものにする。
 * 下の階層は読まない。GitHub は直下のファイルだけをワークフローとして扱うため。
 * フォルダがファイルやシンボリックリンクなら、フォルダごと読めなかったものにする。ファイルが `MAX_WORKFLOW_FILES` を超えるときも同じ。
 * GraphQL の誤りが、すべて権限、見つからない、資源の上限のどれかなら、読めなかったものにする。
 *
 * @param fullName `owner/name`。保存した正式な表記だけが来る。
 * @param graphql 1回の GraphQL の問い合わせ。
 * @returns ファイルごとのきっかけ(フォルダの項目の順)、フォルダごと読めなければ `UNREADABLE`、問い合わせられなければ失敗の種類。
 */
export async function readWorkflows(
  fullName: string,
  graphql: GraphqlCall,
): Promise<GithubAnswer<readonly WorkflowRead[] | typeof UNREADABLE>> {
  const slash = fullName.indexOf("/");
  const repository = {
    owner: fullName.slice(0, slash),
    name: fullName.slice(slash + 1),
  };
  const listed = await graphql(ENTRIES_QUERY, repository, ANSWER_TYPES);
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
