/**
 * パイプラインのテストが、サーバーの API を呼ぶ道具。
 *
 * 型付きのクライアント(`@tools/e2e-support/api`)を使うので、API の形が変わると、型検査で落ちる。
 * 待つときは、固定の待ちを置かず、Playwright の `expect.poll` で、状態が揃うまで読み直す。
 */

import {
  apiOf,
  expectStatus,
  type PatchSettings,
} from "@tools/e2e-support/api";

import type { FlowPattern } from "@/shared/flow-pattern";

type ItemKind = "feature" | "bug";

/**
 * プロダクトを1つ登録し、リポジトリを候補の一覧から引いて足す。
 *
 * @param url サーバーの URL。
 * @param name プロダクトの名前。
 * @param repositories 足すリポジトリの `owner/name`。偽の gh が候補に答える origin から選ぶ。
 * @returns プロダクトの ID。
 */
export async function registerProduct(
  url: string,
  name: string,
  repositories: readonly string[],
): Promise<string> {
  const api = apiOf(url);
  const listed = await expectStatus(
    api.github.repositories.$get({ query: { for: "work" } }),
    200,
    "GET github/repositories",
  );
  const candidates = (await listed.json()).items;
  const created = await expectStatus(
    api.products.$post({ json: { name } }),
    201,
    "POST products",
  );
  const { id } = await created.json();
  for (const fullName of repositories) {
    const found = candidates.find(
      (candidate) => candidate.fullName === fullName,
    );
    if (found === undefined) throw new Error(`No candidate for ${fullName}`);
    await expectStatus(
      api.products[":id"].repositories.$post({
        param: { id },
        json: { githubId: found.githubId },
      }),
      201,
      `POST repository ${fullName}`,
    );
  }
  return id;
}

/**
 * タスクを1つ足す。
 *
 * @param url サーバーの URL。
 * @param item 足すタスク。説明は、本文のあるものにする。
 * @returns タスクの ID。
 */
export async function addWorkItem(
  url: string,
  item: {
    readonly title: string;
    readonly kind: ItemKind;
    readonly description: string;
    readonly productId: string;
    readonly repository: string;
    readonly pattern?: FlowPattern;
  },
): Promise<string> {
  const created = await expectStatus(
    apiOf(url)["work-items"].$post({ json: item }),
    201,
    "POST work-items",
  );
  return (await created.json()).id;
}

/**
 * ファクトリーの設定を、画面の操作と同じ API で変える。
 *
 * @param url サーバーの URL。
 * @param settings 変える設定。省いた設定は変えない。
 */
export async function patchSettings(
  url: string,
  settings: PatchSettings,
): Promise<void> {
  await expectStatus(
    apiOf(url).factory.settings.$patch({ json: settings }),
    204,
    "PATCH factory/settings",
  );
}

/**
 * ラベルを付けた Issue と PR の読み込みの様子を、ファクトリーの状態から読む。
 *
 * @param url サーバーの URL。
 */
export async function readGithubIntake(url: string) {
  const response = await expectStatus(
    apiOf(url).factory.$get(),
    200,
    "GET factory",
  );
  return (await response.json()).githubIntake;
}

/**
 * タスクの詳細を読む。
 *
 * @param url サーバーの URL。
 * @param id タスクの ID。
 */
export async function readItem(url: string, id: string) {
  const response = await expectStatus(
    apiOf(url)["work-items"][":id"].$get({ param: { id } }),
    200,
    `GET work-items/${id}`,
  );
  return response.json();
}

/**
 * タスクを削除する。
 *
 * @param url サーバーの URL。
 * @param id タスクの ID。
 */
export async function deleteItem(url: string, id: string): Promise<void> {
  await expectStatus(
    apiOf(url)["work-items"][":id"].$delete({ param: { id } }),
    204,
    `DELETE work-items/${id}`,
  );
}

/**
 * タスクの実行を、新しい順に読む。
 *
 * @param url サーバーの URL。
 * @param id タスクの ID。
 */
export async function readRuns(url: string, id: string) {
  const response = await expectStatus(
    apiOf(url)["work-items"][":id"].runs.$get({ param: { id } }),
    200,
    `GET work-items/${id}/runs`,
  );
  return (await response.json()).items;
}

/**
 * 偽の gh の置き場の、1行1件の記録(`posted.jsonl` など)を読む。
 *
 * @param file 記録のファイル。
 * @returns 書かれた順の行。ファイルがまだなければ空。
 */
export async function readRecords(file: string): Promise<unknown[]> {
  const handle = Bun.file(file);
  if (!(await handle.exists())) return [];
  return (await handle.text())
    .split("\n")
    .filter((line) => line !== "")
    .map((line): unknown => JSON.parse(line));
}

/**
 * タスクの一覧を、終わっていないものと、終わったものをつなげて読む。
 *
 * @param url サーバーの URL。
 */
export async function listItems(url: string) {
  const api = apiOf(url)["work-items"];
  const open = await expectStatus(api.$get(), 200, "GET work-items");
  const done = await expectStatus(
    api.done.$get({ query: { limit: "100" } }),
    200,
    "GET work-items/done",
  );
  return [...(await open.json()).items, ...(await done.json()).items];
}
