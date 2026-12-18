/**
 * 見本を API から登録し、偽のコマンドで本物の実行を流して、撮る状態を作る。
 *
 * 状態は、DB を直接書き換えずに、サーバーの着手、検証、PR の作成と取り込みを通して作る。
 * 本番のコードに、見本のための抜け道を作らないため。
 */

import { join } from "node:path";

import { z } from "zod";

import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";
import { REPLY_FOOTER } from "@/server/domain/github-reply";
import { LIST_MAX_LIMIT } from "@/shared/server-limits";

import {
  apiOf,
  expectStatus,
  type PatchSettings,
  REQUEST_TIMEOUT_MS,
} from "./api";
import { REVISION_SLEEP_FILE } from "./fake-claude";
import {
  commentsPath,
  type FakeIssuesFile,
  issuesPath,
  pullRequestsPath,
  repliesPath,
  repositoryOverridePath,
} from "./fake-gh";
import type { Fakes } from "./fakes";
import { DESIGN_REDO_NOTE } from "./gate-document-fixtures";
import {
  addHumanCommit,
  addPullRequestRef,
  divergeBranch,
  readPullRequestRef,
} from "./origins";
import type { RoutedChoice } from "./pattern-fixtures";
import {
  REVIEW_FIXTURE_KEYS,
  REVIEW_ITEM_TITLES,
  REVIEW_PULL_REQUESTS,
  type ReviewPullRequestFixture,
} from "./review-fixtures";
import type { SeededIds } from "./scenarios";
import {
  CI_FILES_WORK_ITEM,
  GITHUB_COMMENTS,
  ISSUE_CHANGES,
  ISSUE_FLOW_ITEMS,
  ISSUE_ROUTED_ITEM,
  ISSUE_STOP_ITEMS,
  ISSUE_WORK_ITEMS,
  MCP_WORK_ITEM,
  REVISION_REQUESTS,
  SEED_PRODUCTS,
  SEED_WORK_ITEMS,
  type SeedGithubComment,
  type SeedWorkItem,
  STORE_WORK_ITEMS,
} from "./seed";

// 本文に書いた指摘への返信の、枠の2行目。`github-reply.ts` の `FINDING_ANSWERS_LINE` と同じ文である。
// knip は `tools/ui-check/` を入口に数えないので、src の定数を export して使えない。
const FINDING_ANSWERS_LINE = "レビューの本文に書いた指摘に答えます。";

// 状態が揃うのを待つ間に、一覧を読み直す間隔と、1つの待ちを諦めるまでの時間。
const POLL_INTERVAL_MS = 500;
const WAIT_LIMIT_MS = 120_000;

// GitHub のコメントの取り込みの回は60秒ごと。1回待ちを逃しても受け取れるよう、2回分に余裕を足す。
const INTAKE_WAIT_LIMIT_MS = 150_000;

/**
 * 一覧の1行のうち、待ちに使う値。
 *
 * 型付きのクライアントの応答(`WorkItemSummary`)を代入できなければ、型検査で落ちる。
 */
type ListedItem = {
  readonly id: string;
  readonly status: string;
  readonly startBlocker: string | null;
  readonly pullRequestConflicting: boolean;
  readonly run: {
    readonly phase: string;
    readonly prNumber: number | null;
  } | null;
};

/** 待ちの間に、作業項目に期待する状態。省いた値は見ない。 */
type Expectation = {
  /** 失敗の理由に出す名前。 */
  readonly label: string;
  readonly id: string;
  readonly status: string;
  /** 着手できない理由。 */
  readonly startBlocker?: string;
  /** 最後の実行の段階。 */
  readonly phase?: string;
  /** PR が既定のブランチと衝突している印。 */
  readonly pullRequestConflicting?: boolean;
};

/**
 * 期待に合わない作業項目を、理由の文にして返す。
 *
 * @param items 一覧の行。
 * @param expectations 期待する状態。
 * @returns 合わない値ごとに `<名前>: <値> is <今>, want <期待>` の文。すべて合えば空。実行や理由がない値は `none` と書く。
 */
export function unmetExpectations(
  items: readonly ListedItem[],
  expectations: readonly Expectation[],
): string[] {
  return expectations.flatMap((expected) => {
    const item = items.find((listed) => listed.id === expected.id);
    if (item === undefined) return [`${expected.label}: not in the list`];
    const actual = {
      status: item.status,
      startBlocker: item.startBlocker ?? "none",
      phase: item.run?.phase ?? "none",
      pullRequestConflicting: item.pullRequestConflicting,
    };
    const checks = [
      ["status", "status", expected.status],
      ["start blocker", "startBlocker", expected.startBlocker],
      ["phase", "phase", expected.phase],
      [
        "conflict mark",
        "pullRequestConflicting",
        expected.pullRequestConflicting,
      ],
    ] as const;
    return checks.flatMap(([name, key, want]) =>
      want === undefined || actual[key] === want
        ? []
        : [`${expected.label}: ${name} is ${actual[key]}, want ${want}`],
    );
  });
}

/**
 * 要件か設計の門で止まった項目の文書を、画面のボタンと同じ API で承認する。
 *
 * 一番新しい実行の文書の指紋を読み、その指紋を送る。
 *
 * @throws 文書がないときと、承認が通らなかったとき。
 */
async function approveGate(
  baseUrl: string,
  workItemId: string,
  document: "requirements" | "design",
): Promise<void> {
  const [run] = await runsOf(baseUrl, workItemId);
  const recorded = run?.[document];
  if (run === undefined || recorded === null || recorded === undefined) {
    throw new Error(`The item ${workItemId} has no ${document} to approve`);
  }
  const approval =
    apiOf(baseUrl)["work-items"][":id"].runs[":runId"][`${document}-approval`];
  await expectStatus(
    approval.$post({
      param: { id: workItemId, runId: run.id },
      json: { digest: recorded.digest },
    }),
    200,
    `Approve the ${document}`,
  );
}

/**
 * 設計の門で止まった項目の設計を、画面の操作と同じ API で、注文を添えて書き直させる。
 *
 * 一番新しい実行の設計の指紋を読み、その指紋と注文を送る。
 *
 * @throws 設計がないときと、やり直しが通らなかったとき。
 */
async function redoDesign(
  baseUrl: string,
  workItemId: string,
  note: string,
): Promise<void> {
  const [run] = await runsOf(baseUrl, workItemId);
  if (run === undefined || run.design === null) {
    throw new Error(`The item ${workItemId} has no design to redo`);
  }
  await expectStatus(
    apiOf(baseUrl)["work-items"][":id"].runs[":runId"]["design-redo"].$post({
      param: { id: workItemId, runId: run.id },
      json: { digest: run.design.digest, note },
    }),
    200,
    "Redo the design",
  );
}

/**
 * 設計を書き直させた項目が、書き直した設計の門で止まるのを待つ。
 *
 * 一番新しい実行が、やり直しで足された実行で、設計の確認を待つ一時停止になっていれば、止まっている。
 * やり直しを頼んだ直後も、項目は一時停止なので、項目の状態では、止まったかを見分けられない。
 *
 * @throws 時間内に止まらなかったとき。
 */
async function waitForRedoneDesign(
  baseUrl: string,
  workItemId: string,
): Promise<void> {
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const [run] = await runsOf(baseUrl, workItemId);
    if (
      run?.designRedo != null &&
      run.design !== null &&
      run.result === "paused" &&
      run.pauseReason === "design_review" &&
      !run.resumeRequested
    ) {
      return;
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the redone design of ${workItemId}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/** 作業項目の一覧(終わっていないもの)を読む。 */
async function readOpenItems(baseUrl: string) {
  const response = await expectStatus(
    apiOf(baseUrl)["work-items"].$get(),
    200,
    "GET work-items",
  );
  return (await response.json()).items;
}

// 終わっていない項目の一覧と、終わった項目の一覧をつなげて読む。PR の取り込みで終わった項目は、終わっていない項目の一覧から外れるため。
// 終わった項目は、API が一度に返す上限まで読む。見本の数はそれより少ない。
async function listItems(baseUrl: string): Promise<ListedItem[]> {
  const api = apiOf(baseUrl)["work-items"];
  const [open, done] = await Promise.all([
    readOpenItems(baseUrl),
    expectStatus(
      api.done.$get({ query: { limit: `${LIST_MAX_LIMIT}` } }),
      200,
      "GET work-items/done",
    ).then(async (response) => (await response.json()).items),
  ]);
  return [...open, ...done];
}

/**
 * 作業項目が期待の状態に揃うまで、一覧を読み直して待つ。
 *
 * @throws `WAIT_LIMIT_MS` を過ぎても揃わなければ、揃わない値を並べた `Error`。
 */
async function waitFor(
  baseUrl: string,
  label: string,
  expectations: readonly Expectation[],
): Promise<ListedItem[]> {
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const items = await listItems(baseUrl);
    const unmet = unmetExpectations(items, expectations);
    if (unmet.length === 0) return items;
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for ${label}:\n  ${unmet.join("\n  ")}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/** 見本のプロダクトとリポジトリを登録し、登録した順に名前と ID を返す。リポジトリは、候補の一覧から ID を引いて登録する。 */
async function seedProducts(
  baseUrl: string,
): Promise<{ readonly name: string; readonly id: string }[]> {
  const api = apiOf(baseUrl);
  const listed = await expectStatus(
    api.github.repositories.$get({ query: { for: "work" } }),
    200,
    "GET github/repositories",
  );
  const candidates = (await listed.json()).items;
  const idOf = (fullName: string) => {
    const found = candidates.find(
      (candidate) => candidate.fullName === fullName,
    );
    if (found === undefined) throw new Error(`No candidate for ${fullName}`);
    return found.githubId;
  };
  const seeded: { readonly name: string; readonly id: string }[] = [];
  for (const product of SEED_PRODUCTS) {
    const created = await expectStatus(
      api.products.$post({ json: { name: product.name } }),
      201,
      "Seed a product",
    );
    const { id } = await created.json();
    const route = api.products[":id"];
    for (const repository of product.repositories) {
      await expectStatus(
        route.repositories.$post({
          param: { id },
          json: { githubId: idOf(repository) },
        }),
        201,
        "Seed a repository",
      );
    }
    if (product.extension !== undefined) {
      await expectStatus(
        route.extension.$put({
          param: { id },
          json: { githubId: idOf(product.extension) },
        }),
        204,
        "PUT the extension",
      );
    }
    if (product.issueLabelPrefix !== undefined) {
      await expectStatus(
        route["issue-label"].$put({
          param: { id },
          json: { prefix: product.issueLabelPrefix },
        }),
        204,
        "PUT the issue label",
      );
    }
    seeded.push({ name: product.name, id });
  }
  return seeded;
}

/**
 * 見本の作業項目を1つ登録し、ID を返す。
 *
 * プロダクトは、見本のプロダクトの名前から ID を引いて付ける。リポジトリは、選んだ項目だけに付ける。
 */
async function addWorkItem(
  baseUrl: string,
  productIds: ReadonlyMap<string, string>,
  { product, repository, ...item }: SeedWorkItem,
): Promise<string> {
  const productId = product === undefined ? null : productIds.get(product);
  if (productId === undefined) {
    throw new Error(`Unknown seed product: ${product}`);
  }
  const created = await expectStatus(
    apiOf(baseUrl)["work-items"].$post({
      json: { ...item, productId, repository: repository ?? null },
    }),
    201,
    "Seed a work item",
  );
  return (await created.json()).id;
}

const mcpAddedSchema = z.object({
  result: z.object({
    structuredContent: z.object({ id: z.string().optional() }).optional(),
  }),
});

/**
 * MCP の入口から、保留で作業項目を足し、ID を返す。
 *
 * 入口の使い方(JSON-RPC の `tools/call`)をそのまま送る。作業項目の「追加元」が MCP になる。
 */
async function addThroughMcp(
  baseUrl: string,
  item: typeof MCP_WORK_ITEM,
): Promise<string> {
  const response = await fetch(new URL("mcp", baseUrl), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "add_work_item", arguments: { ...item, hold: true } },
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const text = await response.text();
  const fail = () =>
    new Error(
      `Failed to add a work item through MCP: ${response.status} ${text}`,
    );
  if (response.status !== 200) throw fail();
  const id = mcpAddedSchema.parse(JSON.parse(text)).result.structuredContent
    ?.id;
  if (id === undefined) throw fail();
  return id;
}

/** ファクトリーの状態(ログインと設定)を読む。 */
async function readFactory(baseUrl: string) {
  const response = await expectStatus(
    apiOf(baseUrl).factory.$get(),
    200,
    "GET factory",
  );
  return response.json();
}

// 基本のモデルを読む。流れの途中で選んだ後に、前の値へ戻すため。
async function readAgentModel(baseUrl: string) {
  return (await readFactory(baseUrl)).settings.agentModel;
}

/**
 * ファクトリーの設定を、画面の操作と同じ API で変える。
 *
 * @param settings 変える設定。省いた設定は変えない。
 */
async function patchSettings(
  baseUrl: string,
  settings: PatchSettings,
): Promise<void> {
  await expectStatus(
    apiOf(baseUrl).factory.settings.$patch({ json: settings }),
    204,
    "PATCH factory/settings",
  );
}

/**
 * サーバーが、偽の claude のログインと、使い捨ての置き場のログインのフォルダを使っていることを確かめる。
 *
 * ログインしている間は、設定画面にログインのコマンドが出ず、画像では確かめられないため、API から読む。
 *
 * @param baseUrl サーバーの URL。
 * @param folder 使い捨ての置き場。ログインのコマンドが指すフォルダは、この中にあるはず。
 * @throws ログインしていないか、コマンドがほかの場所を指していれば `Error`。
 */
export async function assertIsolatedLogin(
  baseUrl: string,
  folder: string,
): Promise<void> {
  const { login } = await readFactory(baseUrl);
  if (!login.loggedIn) throw new Error("The fake claude is not logged in");
  if (!login.command.includes(folder)) {
    throw new Error(`The login folder is outside ${folder}: ${login.command}`);
  }
}

function prNumberOf(items: readonly ListedItem[], id: string): number {
  const number = items.find((item) => item.id === id)?.run?.prNumber;
  if (number == null) throw new Error(`No pull request for ${id}`);
  return number;
}

/** 期間の数字を読む。 */
async function readMetrics(baseUrl: string) {
  const response = await expectStatus(
    apiOf(baseUrl).metrics.$get({ query: {} }),
    200,
    "GET metrics",
  );
  return response.json();
}

/**
 * マージした PR の人のコミットが、1つとして数えられたことを、期間の数字の API から確かめる。
 *
 * 数は画面に出ないので、偽の git の包みで数える道が動いたかを、画像では確かめられないため。
 * マージの後の数字は、見張りが読んだ後でないと決まらないので、ここでは見ない(`waitForPostMergeResults`)。
 *
 * @throws 合わなければ、読んだ値を添えた `Error`。
 */
async function assertHumanCommitCounted(baseUrl: string): Promise<void> {
  const metrics = await readMetrics(baseUrl);
  if (
    metrics.mergedCount !== 3 ||
    metrics.humanCommitTotal !== 1 ||
    metrics.uncountedMergeCount !== 0
  ) {
    throw new Error(
      `Expected three merges with one human commit, got ${JSON.stringify(metrics)}`,
    );
  }
}

/**
 * マージした3つの項目の、マージの後の CI の結果が決まるのを待ち、期間の数字にも、1件の失敗が数えられたことを確かめる。
 *
 * 偽の gh は、マージのコミットのチェックを、通った(`merged`)、失敗した(`failed`)、終わらない(`waiting`)ものとして答える(`mergeChecksAnswer`)。
 * 見張りは、サーバーの起動の直後に読む。
 * 数字は画面の「主な指標」に出るので、通ったマージと失敗したマージの2件のうち、1件の失敗が数えられたことを確かめる。
 *
 * @param baseUrl サーバーの URL。
 * @param items 3つの項目の ID。
 * @throws `WAIT_LIMIT_MS` を過ぎても結果が決まらないか、結果や数字が合わなければ、読んだ値を添えた `Error`。
 */
async function waitForPostMergeResults(
  baseUrl: string,
  items: {
    readonly merged: string;
    readonly failed: string;
    readonly waiting: string;
  },
): Promise<void> {
  const expected = [
    [items.merged, "done", "passed"],
    [items.failed, "merge_checking", "failed"],
    [items.waiting, "merge_checking", "waiting"],
  ] as const;
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const reads: string[] = [];
    for (const [id] of expected) {
      const { status, postMerge } = await readDetail(baseUrl, id);
      reads.push(`${status}/${postMerge}`);
    }
    const wanted = expected.map(([, status, ci]) => `${status}/${ci}`);
    if (reads.join(",") === wanted.join(",")) break;
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the CI after the merge: wanted ${wanted.join(",")}, got ${reads.join(",")}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
  const metrics = await readMetrics(baseUrl);
  if (
    metrics.postMergeCiFailures.numerator !== 1 ||
    metrics.postMergeCiFailures.denominator !== 2
  ) {
    throw new Error(
      `Expected one failed CI out of two after the merge, got ${JSON.stringify(metrics)}`,
    );
  }
}

/** 作業項目の詳細を、API から読む。 */
async function readDetail(baseUrl: string, workItemId: string) {
  const response = await expectStatus(
    apiOf(baseUrl)["work-items"][":id"].$get({ param: { id: workItemId } }),
    200,
    `GET ${workItemId}`,
  );
  return response.json();
}

/** 作業項目の実行を、新しい順に、API から読む。 */
async function runsOf(baseUrl: string, workItemId: string) {
  const response = await expectStatus(
    apiOf(baseUrl)["work-items"][":id"].runs.$get({
      param: { id: workItemId },
    }),
    200,
    `GET runs of ${workItemId}`,
  );
  return (await response.json()).items;
}

/**
 * 項目の一番新しい実行の起動が、`system/init` まで届くのを待つ。
 *
 * 実装の段階に入っただけでは、偽の claude が `system/init` を書いたかは決まらない。
 * 書く前に止めると、回の見出しの下の claude の版の行が、撮るたびに出たり出なかったりして、画面の高さが動く。
 *
 * @throws 時間内に届かなかったとき。
 */
async function waitForAgentInit(
  baseUrl: string,
  workItemId: string,
): Promise<void> {
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const [run] = await runsOf(baseUrl, workItemId);
    if (run !== undefined && run.claudeCodeVersions.length > 0) return;
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the agent of ${workItemId} to start`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * 作業項目の、GitHub のコメントへの返信の投稿の記録を、古い順の実行から、API で読む。
 *
 * 答えを持つ GitHub の中身ごとに、記録(なければ null)を返す。画面と CLI で打った中身は、数えない。
 */
async function replyPostsOf(baseUrl: string, workItemId: string) {
  const runs = await runsOf(baseUrl, workItemId);
  return runs
    .toReversed()
    .flatMap((run) =>
      (run.changeRequest?.entries ?? []).flatMap((entry) =>
        entry.github === null || entry.reply === null ? [] : [entry.reply.post],
      ),
    );
}

/**
 * GitHub のコメントへの答えが、すべて投稿の記録を持ち、投稿の途中のものがなくなるのを待つ。
 *
 * 投稿は、修正の実行が終わった直後の見張りが行う。サーバーを起動し直す前に待つ。
 * 途中で止めると、結果が分からない記録が残り、撮る画面が変わるため。
 *
 * @param count GitHub のコメントへの答えの数。
 */
async function waitForPosts(
  baseUrl: string,
  label: string,
  workItemId: string,
  count: number,
): Promise<void> {
  const deadline = performance.now() + INTAKE_WAIT_LIMIT_MS;
  for (;;) {
    const posts = await replyPostsOf(baseUrl, workItemId);
    if (
      posts.length === count &&
      posts.every((post) => post !== null && post.state !== "posting")
    ) {
      return;
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${INTAKE_WAIT_LIMIT_MS} ms waiting for the replies of ${label} to be posted: ${JSON.stringify(posts)}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * 返信の投稿の状態が、見本の意図どおりかを確かめる。
 *
 * - `merged`: 行コメントと会話のコメントへの返信が、どちらも書かれる
 * - `revised`: 1回目と3回目は書かれ、2回目は止められる(この Mac のパスが残る)
 * - `closed`: 見送りの答えが、この Mac のパスを案内するので、止められる(`local_path`)
 * - 偽の gh が受けた書き込みは、すべて見えない印(`FACTORY_POST_MARKER`)で始まり、自動の返信の1行(`REPLY_FOOTER`)で終わる
 * - 受け取ったコメントには、目のリアクションがつく
 * - 書き込みの本文(最初の空行より後)は、引用の印(`> `)で始まる行を持たず、エージェントが書いた Markdown のままである
 *
 * @throws 食い違えば `Error`。撮る画面が、意図した状態でなくなるため。
 */
async function assertReplyPosts(
  baseUrl: string,
  fakes: Fakes,
  items: {
    readonly merged: string;
    readonly revised: string;
    readonly closed: string;
  },
): Promise<void> {
  const summarize = async (id: string) =>
    (await replyPostsOf(baseUrl, id)).map(
      (post) => `${post?.state}:${post?.reason ?? ""}`,
    );
  const expected = [
    [items.merged, ["posted:", "posted:"]],
    [items.revised, ["posted:", "held:local_path", "posted:"]],
    [items.closed, ["held:local_path"]],
  ] as const;
  for (const [id, states] of expected) {
    const actual = await summarize(id);
    if (JSON.stringify(actual) !== JSON.stringify(states)) {
      throw new Error(
        `Expected the posts of ${id} to be ${JSON.stringify(states)}, got ${JSON.stringify(actual)}`,
      );
    }
  }
  const written = (await Bun.file(join(fakes.ghState, "posted.jsonl")).text())
    .trim()
    .split("\n")
    .map((line): unknown => JSON.parse(line));
  const bodies = written.flatMap(
    (line) => z.object({ body: z.string() }).safeParse(line).data?.body ?? [],
  );
  const typed = Object.values(REVISION_REQUESTS).flat();
  if (
    bodies.length !== 4 ||
    bodies.some(
      (body) =>
        !body.startsWith(`${FACTORY_POST_MARKER}\n`) ||
        !body.endsWith(`\n\n${REPLY_FOOTER}`) ||
        typed.some((text) => body.includes(text)),
    )
  ) {
    throw new Error(
      `Expected 4 posts that start with the marker and carry no typed request, got ${JSON.stringify(bodies)}`,
    );
  }
  // 受け取ったコメントには、目のリアクションがつく。
  const reacted = new Set(
    (await Bun.file(join(fakes.ghState, "reactions.jsonl")).text())
      .split("\n")
      .flatMap(
        (line) =>
          z.object({ subject: z.string() }).safeParse(JSON.parse(line || "{}"))
            .data?.subject ?? [],
      ),
  );
  const unreacted = [
    ...GITHUB_COMMENTS.answered,
    ...GITHUB_COMMENTS.revised,
    ...GITHUB_COMMENTS.declined,
  ].filter((comment) => !reacted.has(comment.id));
  if (unreacted.length > 0) {
    throw new Error(
      `Expected a reaction to every received comment, missing ${JSON.stringify(unreacted.map((comment) => comment.id))}`,
    );
  }
  // 枠は、最初の空行までである。その後の本文は、引用にしない。末尾の1行は、本文でない。
  const quoted = bodies.filter((body) =>
    body
      .split("\n\n")
      .slice(1, -1)
      .join("\n\n")
      .split("\n")
      .some((line) => line.startsWith(">")),
  );
  if (quoted.length > 0) {
    throw new Error(
      `Expected no line of the text of a post to be a quote, got ${JSON.stringify(quoted)}`,
    );
  }
}

/** 作業項目の一番新しい実行を、API から読む。 */
async function latestRunOf(baseUrl: string, workItemId: string) {
  const [latest] = await runsOf(baseUrl, workItemId);
  if (latest === undefined) throw new Error(`No run for ${workItemId}`);
  return latest;
}

/**
 * 作業項目の、PR を作った実行のうち、一番新しいものの ID を、API から読む。
 * 閉じた理由は、修正の実行ではなく、PR を作った実行に付ける。
 */
async function pullRequestRunIdOf(
  baseUrl: string,
  workItemId: string,
): Promise<string> {
  const run = (await runsOf(baseUrl, workItemId)).find(
    (candidate) => candidate.originRunId === null,
  );
  if (run === undefined)
    throw new Error(`No pull request run for ${workItemId}`);
  return run.id;
}

/**
 * 修正の実行が、その数まで揃って終わり、作業項目が確認待ちに戻るのを待つ。
 *
 * @param count 修正の実行の数。
 * @throws `WAIT_LIMIT_MS` を過ぎても、その数の修正の実行が終わらなければ `Error`。
 */
async function waitForRevisions(
  baseUrl: string,
  label: string,
  workItemId: string,
  count: number,
): Promise<void> {
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const runs = await runsOf(baseUrl, workItemId);
    const revisions = runs.filter((run) => run.originRunId !== null);
    const [latest] = runs;
    if (revisions.length === count && latest?.result !== "running") {
      // 実行が終わった後に、作業項目が確認待ちに戻るのと同じトランザクションで書かれる。念のため、一覧でも確かめる。
      await waitFor(baseUrl, `${label} to return to review`, [
        { label, id: workItemId, status: "in_review" },
      ]);
      return;
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for ${label}: ${revisions.length} revision runs, want ${count}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * 修正の依頼を出し、修正の実行が終わって、作業項目が確認待ちに戻るのを待つ。
 *
 * @param count 依頼を出した後の、修正の実行の数。
 * @throws `WAIT_LIMIT_MS` を過ぎても、その数の修正の実行が終わらなければ `Error`。
 */
async function requestAndWait(
  baseUrl: string,
  label: string,
  workItemId: string,
  content: string,
  count: number,
): Promise<void> {
  await requestChange(baseUrl, workItemId, content);
  await waitForRevisions(baseUrl, label, workItemId, count);
}

/**
 * 作業項目に、画面と同じ API で、状態を替える操作(本文のない POST)を頼む。
 *
 * @param action 操作の名前。API のパスの末尾と同じである。
 */
async function postAction(
  baseUrl: string,
  workItemId: string,
  action:
    "hold" | "release" | "retry" | "pause" | "cancel" | "conflict-resolution",
): Promise<void> {
  await expectStatus(
    apiOf(baseUrl)["work-items"][":id"][action].$post({
      param: { id: workItemId },
      json: {},
    }),
    204,
    `POST ${action} of ${workItemId}`,
  );
}

/**
 * 作業項目を、列の中で動かす。
 *
 * @param afterId この項目の後ろへ動かす。null なら、列の先頭へ動かす。
 */
async function moveAfter(
  baseUrl: string,
  workItemId: string,
  afterId: string | null,
): Promise<void> {
  await expectStatus(
    apiOf(baseUrl)["work-items"][":id"].move.$post({
      param: { id: workItemId },
      json: { afterId },
    }),
    204,
    `POST move of ${workItemId}`,
  );
}

/** 作業項目に、画面と同じ API で、修正の依頼を出す。 */
async function requestChange(
  baseUrl: string,
  workItemId: string,
  content: string,
): Promise<void> {
  await expectStatus(
    apiOf(baseUrl)["work-items"][":id"]["change-request"].$post({
      param: { id: workItemId },
      json: { content },
    }),
    204,
    `POST change-request of ${workItemId}`,
  );
}

/** 作業項目の詳細から、並んでいる依頼の中身の数と、GitHub のコメントの受け取りの状態を、API から読む。 */
async function readIntake(baseUrl: string, workItemId: string) {
  const detail = await readDetail(baseUrl, workItemId);
  return {
    queuedEntries: detail.changeRequest?.entries.length ?? 0,
    commentIntake: detail.commentIntake,
  };
}

/**
 * 確認待ちの調査を、人が読んだものとして完了にする。画面の「完了にする」と同じ API を、結果の実行の ID を付けて呼ぶ。
 *
 * 見本で完了の調査を作るため。結果の実行の ID は、詳細から読む。
 */
async function confirmInvestigation(
  baseUrl: string,
  workItemId: string,
): Promise<void> {
  const { confirmRunId } = await readDetail(baseUrl, workItemId);
  if (confirmRunId === null) {
    throw new Error(`The investigation ${workItemId} has no result to confirm`);
  }
  await expectStatus(
    apiOf(baseUrl)["work-items"][":id"].confirm.$post({
      param: { id: workItemId },
      json: { runId: confirmRunId },
    }),
    204,
    `POST confirm of ${workItemId}`,
  );
}

/**
 * 入力待ちの項目を、人が変更不要で完了にする。画面の「変更不要で完了にする」と同じ API を、詳細が見せた止まりの ID を付けて呼ぶ。
 *
 * 見本で、変更不要で完了にした項目を作るため。止まりの ID は、詳細から読む。
 *
 * @param closeIssue 元の Issue も閉じるか。元が Issue でない項目では、閉じる予定は作られない。
 */
async function completeWithoutChange(
  baseUrl: string,
  workItemId: string,
  closeIssue: boolean,
): Promise<void> {
  const { inputRequest } = await readDetail(baseUrl, workItemId);
  if (inputRequest === null) {
    throw new Error(`The item ${workItemId} has no input request to close`);
  }
  await expectStatus(
    apiOf(baseUrl)["work-items"][":id"]["complete-no-change"].$post({
      param: { id: workItemId },
      json: { inputRequestId: inputRequest.id, closeIssue },
    }),
    204,
    `POST complete-no-change of ${workItemId}`,
  );
}

/**
 * 偽の gh の置き場に、PR の GitHub のコメントを書く。
 *
 * コメントの時刻は `since` にそろえる。サーバーは、受け取りを始めた時刻より後に作られ、しばらく編集されていないコメントだけを受け取る。
 * 書いたコメントは、次の取り込みの回が受け取る。ファイルは書き換えるので、受け取った分も含めて渡す。
 */
async function writeComments(
  fakes: Fakes,
  prNumber: number,
  since: string,
  comments: readonly SeedGithubComment[],
): Promise<void> {
  await Bun.write(
    commentsPath(fakes.ghState, prNumber),
    `${JSON.stringify({ since, comments })}\n`,
  );
}

/** 並んだ依頼が、その数の中身を持つのを待つ。取り込みの回は60秒ごとなので、待ちの上限を、ほかの待ちより長く取る。 */
async function waitForQueuedEntries(
  baseUrl: string,
  label: string,
  workItemId: string,
  count: number,
): Promise<void> {
  const deadline = performance.now() + INTAKE_WAIT_LIMIT_MS;
  for (;;) {
    const { queuedEntries } = await readIntake(baseUrl, workItemId);
    if (queuedEntries === count) return;
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${INTAKE_WAIT_LIMIT_MS} ms waiting for ${label}: ${queuedEntries} queued entries, want ${count}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * 偽の gh の置き場に、リポジトリのラベルを付けた Issue を書く。
 *
 * 書いた Issue は、Issue からの追加の回が読む。ファイルは、リポジトリごとに書き換える。
 */
async function writeIssues(
  fakes: Fakes,
  repository: string,
  issues: FakeIssuesFile["issues"],
): Promise<void> {
  await Bun.write(
    issuesPath(fakes.ghState, repository),
    `${JSON.stringify({ issues })}\n`,
  );
}

/** 見本の PR の名前。 */
type ReviewKey = (typeof REVIEW_FIXTURE_KEYS)[number];

// 「レビューの投稿」を入れてから足す PR。足す順である。
const POSTED_REVIEWS = [
  "findings",
  "readOnly",
  "waiting",
  "held",
  "factoryDraft",
  "discarded",
  "stopped",
  "unconfirmed",
  "clean",
] as const;

// PR を足した時点の姿。先頭のコミットと、ラベルを付けた時刻。書き直しても、動かさない。
// `state` は、後でマージしたときに書く。省くと、開いている。
type PlacedReview = {
  readonly headSha: string;
  readonly labeledAt: string;
  readonly state?: "MERGED";
};

// 項目の ID の表から、PR の名前の項目を引く。なければ、足す流れの誤りである。
function reviewItemOf(
  items: ReadonlyMap<ReviewKey, string>,
  key: ReviewKey,
): string {
  const id = items.get(key);
  if (id === undefined) throw new Error(`No review item for ${key}`);
  return id;
}

/**
 * 見本の PR を、偽の gh の置き場に書き、origin に、PR の参照(`refs/pull/<番号>/head`)を書く。
 *
 * 置き場のファイルは、リポジトリごとに1つである。同じリポジトリの、これまでに書いた PR も、一緒に書き直す。
 * PR の先頭のコミットは、初めて書くときに決め、`heads` に覚える。書き直しても、先頭は動かさない。
 *
 * @param keys 足す PR の名前。
 * @param heads PR の名前ごとの、先頭のコミット。足した分を書き足す。
 */
async function writeReviewPullRequests(
  fakes: Fakes,
  keys: readonly ReviewKey[],
  heads: Map<ReviewKey, PlacedReview>,
): Promise<void> {
  for (const key of keys) {
    const fixture: ReviewPullRequestFixture = REVIEW_PULL_REQUESTS[key];
    heads.set(key, {
      // ファクトリーが作った PR は、参照が既にある。先頭が動くと、指摘を元の項目に渡さないので、書き直さない。
      headSha:
        fixture.madeByFactory === true
          ? await readPullRequestRef(fakes, fixture.repository, fixture.number)
          : await addPullRequestRef(fakes, fixture.repository, fixture.number),
      // コードを動かす方式は、ラベルから15分以内の読み出しで決まる。足す時刻をラベルの時刻にする見本がある。
      labeledAt: fixture.labeledNow
        ? new Date().toISOString()
        : fixture.labeledAt,
    });
  }
  const repositories = new Set(
    [...heads.keys()].map((key) => REVIEW_PULL_REQUESTS[key].repository),
  );
  for (const repository of repositories) {
    const pullRequests = [...heads.entries()].flatMap(([key, placed]) => {
      const fixture: ReviewPullRequestFixture = REVIEW_PULL_REQUESTS[key];
      return fixture.repository === repository
        ? [
            {
              id: fixture.id,
              number: fixture.number,
              labeledAt: placed.labeledAt,
              headSha: placed.headSha,
              ...(placed.state === undefined ? {} : { state: placed.state }),
              ...(fixture.authorId === undefined
                ? {}
                : { authorId: fixture.authorId }),
              ...(fixture.isCrossRepository === undefined
                ? {}
                : { isCrossRepository: fixture.isCrossRepository }),
              ...(fixture.files === undefined ? {} : { files: fixture.files }),
              ...(fixture.pendingReview === undefined
                ? {}
                : { pendingReview: fixture.pendingReview }),
              ...(fixture.discardsDrafts === undefined
                ? {}
                : { discardsDrafts: fixture.discardsDrafts }),
            },
          ]
        : [];
    });
    await Bun.write(
      pullRequestsPath(fakes.ghState, repository),
      `${JSON.stringify({ pullRequests })}\n`,
    );
  }
}

/**
 * 見本の PR が、レビューの項目になるのを待つ。
 *
 * 足した項目の ID は、追加元が GitHub の PR で、タイトルが見本のものを、一覧から引く。
 * 項目は、見本のプロダクトにある。状態は問わない。
 *
 * @param keys 待つ PR の名前。
 * @returns PR の名前ごとの、項目の ID。
 * @throws `WAIT_LIMIT_MS` を過ぎても揃わなければ、読んだ項目を添えた `Error`。
 */
async function waitForReviewItems(
  baseUrl: string,
  productId: string,
  keys: readonly ReviewKey[],
): Promise<ReadonlyMap<ReviewKey, string>> {
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const items = (await readOpenItems(baseUrl)).filter(
      (item) => item.source === "github_pull_request",
    );
    const found = keys.flatMap((key) => {
      const item = items.find(
        (candidate) => candidate.title === REVIEW_ITEM_TITLES[key],
      );
      return item === undefined ? [] : [[key, item] as const];
    });
    if (found.length === keys.length) {
      const wrong = found.filter(([, item]) => item.productId !== productId);
      if (wrong.length > 0) {
        throw new Error(
          `Expected the review items to be in the store product, got ${JSON.stringify(items)}`,
        );
      }
      return new Map(found.map(([key, item]) => [key, item.id]));
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the pull requests to be added: ${JSON.stringify(items)}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * レビューの項目の、一番新しい実行の投稿の状態が、見本の意図どおりに揃うのを待つ。
 *
 * 投稿は、レビューが終わった直後の回が行う。サーバーを起動し直す前に待つ。
 * 途中で止めると、投稿の途中の記録が残り、撮る画面が変わるため。
 *
 * @param expected 項目の ID と、待つ投稿の状態。
 */
async function waitForReviewPostStates(
  baseUrl: string,
  expected: readonly (readonly [string, string])[],
): Promise<void> {
  const deadline = performance.now() + INTAKE_WAIT_LIMIT_MS;
  for (;;) {
    const states = await Promise.all(
      expected.map(async ([id, state]) => {
        const [latest] = await runsOf(baseUrl, id);
        return { id, state, actual: latest?.reviewPostState ?? null };
      }),
    );
    if (states.every(({ state, actual }) => state === actual)) return;
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${INTAKE_WAIT_LIMIT_MS} ms waiting for the reviews to be posted: ${JSON.stringify(states)}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

// 再レビューの見本として足す PR の名前。足せる数の上限(10件)に収まるよう、1つだけ足す。
const REREVIEW_REVIEWS = ["capped"] as const;

/**
 * 項目の実行が `count` 個になり、いちばん新しい実行の結果が、GitHub に送られるのを待つ。
 *
 * 再レビューは、項目を待機中に戻し、新しい実行を足す。実行が終わって、結果が送られるまでを待つ。
 *
 * @param count 待つ実行の数。
 * @returns いちばん新しい実行のきっかけと、送ったレビューの整数の ID(返信が指す行のコメントを決める)。
 * @throws `INTAKE_WAIT_LIMIT_MS` を過ぎても揃わなければ、読んだ実行を添えた `Error`。
 */
async function waitForReviewRuns(
  baseUrl: string,
  workItemId: string,
  count: number,
): Promise<{ readonly trigger: string; readonly reviewId: number }> {
  const deadline = performance.now() + INTAKE_WAIT_LIMIT_MS;
  for (;;) {
    const runs = await runsOf(baseUrl, workItemId);
    const [latest] = runs;
    const id = /pullrequestreview-(\d+)$/.exec(
      latest?.reviewPost?.post?.url ?? "",
    )?.[1];
    if (
      runs.length === count &&
      latest?.result === "succeeded" &&
      latest.reviewPost?.post?.state === "posted" &&
      id !== undefined
    ) {
      return {
        trigger: latest.reviewPost.trigger,
        reviewId: Number.parseInt(id, 10),
      };
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${INTAKE_WAIT_LIMIT_MS} ms waiting for ${count} review runs: ${JSON.stringify(runs)}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

// PR のレビューの見張りの回を、間隔を待たずに流す。「PR のレビュー」を切って入れ直すと、回が流れる。
async function requestReviewRound(baseUrl: string): Promise<void> {
  await patchSettings(baseUrl, { pullRequestReview: false });
  await patchSettings(baseUrl, { pullRequestReview: true });
}

/**
 * いちばん新しい実行の、修正の後の再レビューの判断が、その結果になるのを待つ。
 *
 * @param outcome 待つ判断(`head_moved` など)。
 * @throws `INTAKE_WAIT_LIMIT_MS` を過ぎても揃わなければ、読んだ実行を添えた `Error`。
 */
async function waitForFixRereview(
  baseUrl: string,
  workItemId: string,
  outcome: string,
): Promise<void> {
  const deadline = performance.now() + INTAKE_WAIT_LIMIT_MS;
  for (;;) {
    const [latest] = await runsOf(baseUrl, workItemId);
    if (latest?.fixRereview?.outcome === outcome) return;
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${INTAKE_WAIT_LIMIT_MS} ms waiting for the re-review decision ${outcome}: ${JSON.stringify(latest)}`,
      );
    }
    // 判断は、見張りの回が書く。待つ間に、回を流す。
    await requestReviewRound(baseUrl);
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * ファクトリーが作った PR のレビュー(`findings`)の指摘が、元の項目の修正に渡り、直されるまでを流す。
 *
 * 「自動進行」が入っている間に流す。
 * 1. 見張りの回を流して、指摘を元の項目の修正に渡す。元の項目の修正の実行が、1つ終わるのを待つ
 *    - 偽の claude は、PR 全体への指摘を、回答と答える(質問で、本文が「？」で終わる)。ほかの2件は、直したと答える
 * 2. 見張りの回を流して、修正の後の再レビューを判断させる。偽の gh は、PR の先頭を、PR を作ったときのまま答える
 *    - 本物の GitHub は push で PR の先頭が進むが、ここでは進めない。PR の先頭が、修正の実行が push したコミットと違うので、再レビューは始まらない(`head_moved`)
 * レビューの項目は、確認待ちのまま、人の出番に戻る。結果のタブは、指摘ごとの直し方の印を持つ、1回目の結果のままである。
 *
 * @param ids 元の項目と、レビューの項目の ID。
 * @throws `WAIT_LIMIT_MS` か `INTAKE_WAIT_LIMIT_MS` を過ぎても揃わなければ、`Error`。
 */
async function followFixOfFindings(
  baseUrl: string,
  ids: { readonly origin: string; readonly review: string },
): Promise<void> {
  await requestReviewRound(baseUrl);
  await waitForRevisions(
    baseUrl,
    "item that fixes the findings",
    ids.origin,
    1,
  );
  await waitForFixRereview(baseUrl, ids.review, "head_moved");
}

/**
 * 渡した指摘への返信が、書かれ、スレッドが解決されるのを待ち、書かれたものを確かめる。
 *
 * 見張りの回とは別に、返信の投稿が、修正の実行が終わった直後に流す。投稿の途中で止めると、結果が分からない記録が残り、撮る画面が変わるため、待つ。
 * - 差分の行への指摘の2件は、返信がスレッドに書かれ(`posted`)、スレッドが解決される(`resolved`)
 * - PR 全体への指摘の1件は、スレッドを持たないので、返信が PR の会話のコメントに書かれ(`posted`)、スレッドの解決の記録を持たない(`none`)
 * - 偽の gh が受けた書き込みは、スレッドへの2件の返信と、会話への1件のコメントと、2つのスレッドの解決である
 *   - どの書き込みも、見えない印で始まり、自動の返信の1行で終わり、引用の行を持たない
 *   - 会話のコメントは、本文に書いた指摘への答えの枠の行(`FINDING_ANSWERS_LINE`)を持つ
 *
 * @param originId 指摘を直した元の項目。
 * @throws `INTAKE_WAIT_LIMIT_MS` を過ぎても揃わなければ、`Error`。
 */
async function waitForFindingAnswers(
  baseUrl: string,
  fakes: Fakes,
  originId: string,
): Promise<void> {
  const deadline = performance.now() + INTAKE_WAIT_LIMIT_MS;
  const summarize = async () =>
    (await runsOf(baseUrl, originId)).flatMap((run) =>
      (run.changeRequest?.entries ?? []).flatMap((entry) =>
        entry.finding === null
          ? []
          : [
              `${entry.reply?.post?.state ?? "none"}:${entry.reply?.post?.thread?.state ?? "none"}`,
            ],
      ),
    );
  const expected = ["posted:none", "posted:resolved", "posted:resolved"];
  for (;;) {
    const actual = (await summarize()).toSorted();
    if (JSON.stringify(actual) === JSON.stringify(expected)) break;
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${INTAKE_WAIT_LIMIT_MS} ms waiting for the findings to be answered: ${JSON.stringify(actual)}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
  const lines = async (name: string) =>
    (await Bun.file(join(fakes.ghState, name)).text())
      .split("\n")
      .filter((line) => line !== "")
      .map((line): unknown => JSON.parse(line));
  const written = await lines("posted.jsonl");
  const bodiesOf = (kind: "thread_reply" | "add_comment") =>
    written.flatMap(
      (line) =>
        z.object({ kind: z.literal(kind), body: z.string() }).safeParse(line)
          .data?.body ?? [],
    );
  // スレッドへの返信は、置き場の記録の最後の2件である。前の見本の返信は、その前にある。
  const inThreads = bodiesOf("thread_reply").slice(-2);
  // 会話へのコメントは、前の見本のものと、答えの枠の行で見分ける。
  const inConversation = bodiesOf("add_comment").filter((body) =>
    body.includes(`\n${FINDING_ANSWERS_LINE}\n`),
  );
  const resolved = await lines("resolved-threads.jsonl");
  const isFactoryReply = (body: string) =>
    body.startsWith(`${FACTORY_POST_MARKER}\n`) &&
    body.endsWith(`\n\n${REPLY_FOOTER}`) &&
    !body
      .split("\n")
      .slice(1, -1)
      .some((line) => line.startsWith(">"));
  if (
    resolved.length !== 2 ||
    inThreads.length !== 2 ||
    inConversation.length !== 1 ||
    ![...inThreads, ...inConversation].every(isFactoryReply)
  ) {
    throw new Error(
      `Expected 2 replies in the threads, 1 comment in the conversation and 2 resolved threads, got ${JSON.stringify({ inThreads, inConversation, resolved })}`,
    );
  }
}

// 返信の見本。書き込める人(共同作業者)が、いちばん新しいレビューの最初の指摘に返信する。
function replyFixture(number: number, cycle: number, reviewId: number) {
  return {
    id: `PRRC_reply_${number}_${cycle}`,
    reviewId,
    rootIndex: 0,
    authorId: "U_maintainer",
    authorLogin: "maintainer",
    association: "COLLABORATOR",
    body: "空白だけの語は、呼び出し側で除いています。この指摘は、当たらないと思います。もう一度、確かめてください。",
    path: "src/search/filter-products.ts",
    line: 24,
    createdAt: new Date().toISOString(),
  };
}

/**
 * 再レビューの見本を作る。ラベルの付け直しと、指摘への返信と、返信の上限である。
 *
 * 「レビューの投稿」が入っている間に流す。PR から足せる数の上限(10件)があるので、足す PR は1つだけにする。
 * - stopped: 足してあるレビュー。結果が送られた後に、ラベルの時刻を新しくする。2回目の実行は、きっかけが `relabel` になる
 * - capped: 足す PR。書き込める人(共同作業者)が、続けて3回返信する。4つ目の実行まで流れ、自動の再レビューの上限に達する
 * 返信は、そのつど、いちばん新しいレビューの最初の指摘に書き、前の返信は残す。置き場のファイルに書き、偽の gh が、スレッドの返信として答える。
 *
 * @param stoppedId ラベルを付け直すレビューの項目の ID。
 * @returns 足した項目の ID。
 */
async function addRereviews(
  baseUrl: string,
  fakes: Fakes,
  productId: string,
  heads: Map<ReviewKey, PlacedReview>,
  stoppedId: string,
): Promise<{ readonly capped: string }> {
  // ラベルを付け直す。付け直した時刻は、足したときより新しい。
  const placed = heads.get("stopped");
  if (placed === undefined) throw new Error("No placed review for stopped");
  heads.set("stopped", { ...placed, labeledAt: new Date().toISOString() });
  await writeReviewPullRequests(fakes, REREVIEW_REVIEWS, heads);
  await requestReviewRound(baseUrl);
  const items = await waitForReviewItems(baseUrl, productId, REREVIEW_REVIEWS);
  const capped = reviewItemOf(items, "capped");
  await waitForReviewRuns(baseUrl, stoppedId, 2);
  const number = REVIEW_PULL_REQUESTS.capped.number;
  const replies: ReturnType<typeof replyFixture>[] = [];
  for (let cycle = 1; cycle <= 3; cycle += 1) {
    const latest = await waitForReviewRuns(baseUrl, capped, cycle);
    replies.push(replyFixture(number, cycle, latest.reviewId));
    await Bun.write(
      repliesPath(fakes.ghState, number),
      `${JSON.stringify({ rootCreatedAt: "2026-12-01T00:00:00.000Z", replies })}\n`,
    );
    await requestReviewRound(baseUrl);
  }
  await waitForReviewRuns(baseUrl, capped, 4);
  return { capped };
}

/**
 * 再レビューを待つ項目と、PR が終わって完了にした項目の見本を作る。
 *
 * 自動進行を切った後に流す。待機中に戻った項目は、そのまま待機中に残る。
 * - 待つ項目(`waiting`): 結果が出た項目に、ラベルを付け直す。待機中に戻り、再レビューを待つ
 * - 完了にする項目(`discarded`): PR をマージする。回が、確認待ちの項目を完了にする
 * - やり直す項目(`retried`): 「やり直す」を押す。待機中に戻り、前の回の結果は、結果のタブに出なくなる(状況のタブの回が、投稿の状態の一行を出す)
 * 前の2つは、状況のタブの知らせの帯に、理由が出る。
 *
 * @param baseUrl サーバーの URL。
 * @param fakes 偽の gh の置き場。
 * @param heads PR の名前ごとの、先頭のコミットとラベルの時刻。書き換える。
 * @param ids 待つ項目と、完了にする項目と、やり直す項目の ID。
 * @throws `WAIT_LIMIT_MS` を過ぎても揃わなければ、揃わない値を並べた `Error`。
 */
async function endReviews(
  baseUrl: string,
  fakes: Fakes,
  heads: Map<ReviewKey, PlacedReview>,
  ids: {
    readonly waiting: string;
    readonly ended: string;
    readonly retried: string;
  },
): Promise<void> {
  const waiting = heads.get("waiting");
  const ended = heads.get("discarded");
  if (waiting === undefined || ended === undefined) {
    throw new Error("No placed review for waiting or discarded");
  }
  heads.set("waiting", { ...waiting, labeledAt: new Date().toISOString() });
  heads.set("discarded", { ...ended, state: "MERGED" });
  await writeReviewPullRequests(fakes, [], heads);
  await postAction(baseUrl, ids.retried, "retry");
  await requestReviewRound(baseUrl);
  await waitFor(baseUrl, "the review items to wait or to finish", [
    {
      label: "review that waits for a re-review",
      id: ids.waiting,
      status: "todo",
    },
    {
      label: "review whose pull request was merged",
      id: ids.ended,
      status: "done",
    },
    {
      label: "review that was retried",
      id: ids.retried,
      status: "todo",
    },
  ]);
}

/**
 * Issue からの追加を入れ、見本の Issue が作業項目になるのを待つ。足した後に、1つの Issue を閉じ、その項目が中止になるのも待つ。
 *
 * 入れると、サーバーが間隔を待たずに回を流す(設定を保存した直後)。回は、偽の gh から Issue を読み、ラベルのないリポジトリにはラベルを作る。
 * 足した項目の ID は、追加元が GitHub の Issue で、タイトルが見本のものを、一覧から引く。
 * 足した項目は待機中で、プロダクトを決めた項目と、プロダクトを未定にした項目と、後で閉じる Issue の項目になる。着手の流れには、手を触れない。
 * 閉じる Issue は、偽の gh の置き場で `CLOSED` にする。「Issue からの追加」を切って入れ直し、間隔を待たずに回を流させる。
 * 回が、閉じられた Issue の項目を、着手する前に中止にする。理由(`cancelReason`)が `issue_closed` なのも確かめる。
 * 同じ回の前に、プロダクトを決めた項目の Issue に、足した後の本文の編集とコメントを置く(`ISSUE_CHANGES`)。回が、その変化も見つける。
 *
 * @returns 足した3つの項目の ID。
 * @throws `WAIT_LIMIT_MS` を過ぎても揃わなければ、読んだ項目を添えた `Error`。
 */
async function addIssueItems(
  baseUrl: string,
  fakes: Fakes,
  productId: string,
): Promise<{
  readonly decided: string;
  readonly undecided: string;
  readonly closed: string;
}> {
  const { decided, undecided, closed } = ISSUE_WORK_ITEMS;
  await writeIssues(fakes, decided.repository, [decided.issue]);
  await writeIssues(fakes, undecided.repository, [undecided.issue]);
  await writeIssues(fakes, closed.repository, [closed.issue]);
  await patchSettings(baseUrl, { issueIntake: true });
  const deadline = performance.now() + WAIT_LIMIT_MS;
  const added = await (async () => {
    for (;;) {
      const items = await readOpenItems(baseUrl);
      const fromIssues = items.filter((item) => item.source === "github_issue");
      const decidedItem = fromIssues.find(
        (item) => item.title === decided.issue.title,
      );
      const undecidedItem = fromIssues.find(
        (item) => item.title === undecided.issue.title,
      );
      const closedItem = fromIssues.find(
        (item) => item.title === closed.issue.title,
      );
      if (
        decidedItem !== undefined &&
        undecidedItem !== undefined &&
        closedItem !== undefined
      ) {
        // プロダクトの決まり方が、見本の意図どおりかを確かめる。画面は、決まった項目と、未定の項目の違いを撮る。
        if (
          decidedItem.productId !== productId ||
          undecidedItem.productId !== null ||
          decidedItem.status !== "todo" ||
          undecidedItem.status !== "todo" ||
          closedItem.status !== "todo"
        ) {
          throw new Error(
            `Expected the Issue items to be waiting, one in the product, one undecided and one that is closed later, got ${JSON.stringify(fromIssues)}`,
          );
        }
        return {
          decided: decidedItem.id,
          undecided: undecidedItem.id,
          closed: closedItem.id,
        };
      }
      if (performance.now() > deadline) {
        throw new Error(
          `Timed out after ${WAIT_LIMIT_MS} ms waiting for the Issues to be added: ${JSON.stringify(fromIssues)}`,
        );
      }
      await Bun.sleep(POLL_INTERVAL_MS);
    }
  })();
  // 足した後に、プロダクトを決めた項目の Issue の本文が編集され、コメントが付いたことにする。時刻は、足した後でなければ数えない。
  const now = Date.now();
  await writeIssues(fakes, decided.repository, [
    {
      ...decided.issue,
      changes: {
        lastEditedAt: new Date(now + 1000).toISOString(),
        comments: ISSUE_CHANGES.comments.map((comment, index) => ({
          ...comment,
          createdAt: new Date(now + 2000 + index * 1000).toISOString(),
        })),
      },
    },
  ]);
  // 閉じた Issue は、ラベルを付けた Issue の一覧から外れる。切って入れ直すと、サーバーが、間隔を待たずに回を流す。
  await writeIssues(fakes, closed.repository, [
    { ...closed.issue, state: "CLOSED" },
  ]);
  await patchSettings(baseUrl, { issueIntake: false });
  await patchSettings(baseUrl, { issueIntake: true });
  for (;;) {
    const { status, cancelReason } = await readDetail(baseUrl, added.closed);
    const state = { status, cancelReason };
    if (state.status === "canceled") {
      if (state.cancelReason !== "issue_closed") {
        throw new Error(
          `Expected the item of the closed Issue to be canceled for the closed Issue, got ${JSON.stringify(state)}`,
        );
      }
      break;
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the item of the closed Issue to be canceled: ${JSON.stringify(state)}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
  // 同じ回が、足した後の変化も見つける。ファクトリーが書いたコメントは数えず、2件になる。
  for (;;) {
    const changes = (await readDetail(baseUrl, added.decided)).issue?.changes;
    if (changes !== null && changes !== undefined) {
      if (changes.newComments !== 2) {
        throw new Error(
          `Expected the Issue to have 2 new comments without the one of the factory, got ${JSON.stringify(changes)}`,
        );
      }
      return added;
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the changes of the Issue to be found`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * 同じ失敗が繰り返されて、ファクトリーが足した改善の提案を、待って返す。
 *
 * 足すのは、サーバーを起動した直後の回である。store-api の、検証 `test` が通らなかった3つの項目(`awaitingInput`、`closingStop`、`checksRepeat`)が、同じ失敗として3回続いている。
 * 見本の流れは、提案を足さない。ファクトリーが、本物の流れで足した項目を読む。
 *
 * @returns 提案の項目の ID。
 * @throws `WAIT_LIMIT_MS` を過ぎても足されなければ、読んだ項目を添えた `Error`。提案が1つでも、保留でも、改善の種別でもなければ、その値を添えた `Error`。
 */
async function waitForImprovementProposal(baseUrl: string): Promise<string> {
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const proposals = (await readOpenItems(baseUrl)).filter(
      (item) => item.source === "improvement",
    );
    const [proposal, ...others] = proposals;
    if (proposal !== undefined) {
      if (others.length > 0 || proposal.status !== "on_hold") {
        throw new Error(
          `Expected one improvement proposal that is on hold, got ${JSON.stringify(proposals)}`,
        );
      }
      return proposal.id;
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the improvement proposal to be added`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * マージされた PR を見直すために、ファクトリーが足した、監査の項目を、待って返す。
 *
 * 足すのは、設定の「マージした PR の監査」を入れた直後の回である。見本の流れでマージされた PR が、元になる。
 * 見本の流れは、監査の項目を足さない。ファクトリーが、本物の流れで足した項目を読む。
 *
 * @returns 監査の項目の ID。
 * @throws `WAIT_LIMIT_MS` を過ぎても足されなければ、読んだ項目を添えた `Error`。監査が1つでも、待機中でも、調査の種別でもなければ、その値を添えた `Error`。
 */
async function waitForAudit(baseUrl: string): Promise<string> {
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const audits = (await readOpenItems(baseUrl)).filter(
      (item) => item.source === "audit",
    );
    const [audit, ...others] = audits;
    if (audit !== undefined) {
      if (others.length > 0 || audit.status !== "todo") {
        throw new Error(
          `Expected one audit that is waiting, got ${JSON.stringify(audits)}`,
        );
      }
      return audit.id;
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the audit to be added`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * 変更は要らないと結論して止まる、Issue から足した2項目を入れ、見本の Issue が作業項目になるのを待つ。
 *
 * 偽の gh の置き場に、store-api の Issue を2つ書き、「Issue からの追加」を切って入れ直す。サーバーが、間隔を待たずに回を流す。
 * 足した項目は待機中で、自動進行を始めると着手される。題は `STOP_ITEMS` のものなので、偽の claude が、何もコミットせず、変更は要らないと結論する。
 *
 * @returns 足した2つの項目の ID。
 * @throws `WAIT_LIMIT_MS` を過ぎても揃わなければ、読んだ項目を添えた `Error`。
 */
async function addIssueStopItems(
  baseUrl: string,
  fakes: Fakes,
): Promise<{ readonly unchanged: string; readonly done: string }> {
  const { unchanged, done } = ISSUE_STOP_ITEMS;
  await writeIssues(fakes, unchanged.repository, [unchanged.issue, done.issue]);
  await patchSettings(baseUrl, { issueIntake: false });
  await patchSettings(baseUrl, { issueIntake: true });
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const fromIssues = (await readOpenItems(baseUrl)).filter(
      (item) => item.source === "github_issue",
    );
    const unchangedItem = fromIssues.find(
      (item) => item.title === unchanged.issue.title,
    );
    const doneItem = fromIssues.find((item) => item.title === done.issue.title);
    if (unchangedItem !== undefined && doneItem !== undefined) {
      return { unchanged: unchangedItem.id, done: doneItem.id };
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the Issues that stop unchanged to be added: ${JSON.stringify(fromIssues)}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * 実装の前に書かせる流れを、誰が選んだかを撮る、Issue から足した5項目を入れ、保留にする。
 *
 * 偽の gh の置き場の store-api の Issue に、5つを足し、「Issue からの追加」を切って入れ直す。サーバーが、間隔を待たずに回を流す。
 * 足した項目は待機中のうちに、2つへ、ファクトリーが選んだ流れを書く(`chooseRoutedPattern`)。1つは理由つき、もう1つは理由なしである。
 * 1つへは、人の入口の API で、設計から始める流れを選ぶ。
 * 1つへは、判断を試みた印だけを書く(`chooseRoutedPattern` に null を渡す)。判断して何も選べなかった項目の形になる。
 * 残る1つは、誰も選ばず、印も書かない。
 * そのあと、5つとも保留にする。自動進行を始めても、着手させないため。保留の項目は、流れを変えられる。
 *
 * @param choose ファクトリーが選んだ流れを、見本の DB に書く関数。選ばなかったことを書くときは、null を渡す。
 * @returns 足した5つの項目の ID。
 * @throws `WAIT_LIMIT_MS` を過ぎても揃わなければ、読んだ項目を添えた `Error`。
 */
async function addIssueFlowItems(
  baseUrl: string,
  fakes: Fakes,
  choose: (workItemId: string, choice: RoutedChoice | null) => void,
): Promise<{
  readonly chosen: string;
  readonly noReason: string;
  readonly unjudged: string;
  readonly human: string;
  readonly judgedNothing: string;
}> {
  const { chosen, noReason, unjudged, human, judgedNothing } = ISSUE_FLOW_ITEMS;
  // ファイルは、リポジトリごとに書き換える。先に足した2つの Issue も、そのまま書き直す。
  await writeIssues(fakes, chosen.repository, [
    ISSUE_STOP_ITEMS.unchanged.issue,
    ISSUE_STOP_ITEMS.done.issue,
    chosen.issue,
    noReason.issue,
    unjudged.issue,
    human.issue,
    judgedNothing.issue,
  ]);
  await patchSettings(baseUrl, { issueIntake: false });
  await patchSettings(baseUrl, { issueIntake: true });
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const fromIssues = (await readOpenItems(baseUrl)).filter(
      (item) => item.source === "github_issue",
    );
    const idOf = (title: string) =>
      fromIssues.find((item) => item.title === title)?.id;
    const ids = {
      chosen: idOf(chosen.issue.title),
      noReason: idOf(noReason.issue.title),
      unjudged: idOf(unjudged.issue.title),
      human: idOf(human.issue.title),
      judgedNothing: idOf(judgedNothing.issue.title),
    };
    if (
      ids.chosen !== undefined &&
      ids.noReason !== undefined &&
      ids.unjudged !== undefined &&
      ids.human !== undefined &&
      ids.judgedNothing !== undefined
    ) {
      choose(ids.chosen, chosen.choice);
      choose(ids.noReason, noReason.choice);
      choose(ids.judgedNothing, null);
      await expectStatus(
        apiOf(baseUrl)["work-items"][":id"].$patch({
          param: { id: ids.human },
          json: { pattern: human.pattern },
        }),
        204,
        `PATCH the pattern of ${ids.human}`,
      );
      for (const id of [
        ids.chosen,
        ids.noReason,
        ids.unjudged,
        ids.human,
        ids.judgedNothing,
      ]) {
        await postAction(baseUrl, id, "hold");
      }
      return {
        chosen: ids.chosen,
        noReason: ids.noReason,
        unjudged: ids.unjudged,
        human: ids.human,
        judgedNothing: ids.judgedNothing,
      };
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the Issues of the flow to be added: ${JSON.stringify(fromIssues)}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * 決めることを開いたままにした Issue を足し、ファクトリーが着手の前に、要件から始めるパターンを選ぶのを待つ。
 *
 * 偽の gh の置き場に store-web の Issue を書き、「Issue からの追加」を切って入れ直す。サーバーが、間隔を待たずに回を流す。
 * 足した項目は、判断を待ってから着手する。偽の claude が、説明の「決めること」の節を見て、開いた決めごとがあると答える。
 * 選びを待ち、選んだパターンと、選んだもの(ファクトリー)と、理由が書かれたことを確かめる。
 * 確認待ちの上限に達しているので、項目は待機中のまま残る。
 *
 * @returns 足した項目の ID。
 * @throws `WAIT_LIMIT_MS` を過ぎても選ばれなければ、読んだ詳細を添えた `Error`。
 */
async function addRoutedIssueItem(
  baseUrl: string,
  fakes: Fakes,
): Promise<string> {
  const { repository, issue } = ISSUE_ROUTED_ITEM;
  await writeIssues(fakes, repository, [issue]);
  await patchSettings(baseUrl, { issueIntake: false });
  await patchSettings(baseUrl, { issueIntake: true });
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const found = (await readOpenItems(baseUrl)).find(
      (item) => item.source === "github_issue" && item.title === issue.title,
    );
    const detail =
      found === undefined ? undefined : await readDetail(baseUrl, found.id);
    if (found !== undefined && detail?.patternChosenBy === "factory") {
      if (
        detail.pattern !== "requirements_first" ||
        detail.patternReason === null
      ) {
        throw new Error(
          `Expected the factory to choose the requirements first pattern with a reason, got ${JSON.stringify(detail)}`,
        );
      }
      return found.id;
    }
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the factory to choose the pattern of the Issue: ${JSON.stringify(detail)}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * 元の Issue も閉じて完了にした項目の、閉じる予定が済むのを待つ。
 *
 * 完了にすると、サーバーが間隔を待たずに回を流し、元の Issue にコメントを書いて閉じる。
 * 詳細の `issueClose` が `closed` になれば済んでいる。
 *
 * @throws `WAIT_LIMIT_MS` を過ぎても済まなければ、読んだ値を添えた `Error`。
 */
async function waitForIssueClosed(
  baseUrl: string,
  workItemId: string,
): Promise<void> {
  const deadline = performance.now() + WAIT_LIMIT_MS;
  for (;;) {
    const { issueClose } = await readDetail(baseUrl, workItemId);
    if (issueClose === "closed") return;
    if (performance.now() > deadline) {
      throw new Error(
        `Timed out after ${WAIT_LIMIT_MS} ms waiting for the Issue of ${workItemId} to be closed: ${String(issueClose)}`,
      );
    }
    await Bun.sleep(POLL_INTERVAL_MS);
  }
}

/**
 * 見本を登録し、実行を流して、撮る状態を作る。
 *
 * 1. プロダクトを登録し、「ストア」の4項目と、修正の依頼を出す3項目と、blog-worker の項目を足して自動進行を始める
 *    - 登録の後に、store-mobile の権限を、偽の gh の置き場で外す
 * 2. 修正の依頼を出す3項目を含め、6つが確認待ち、1つが失敗、blog-worker の項目がワークフローの変更で一時停止になるのを待つ
 *    - その後に、自動進行を止める
 *    - 枠が空いているうちに、修正の依頼を出す。依頼は自動進行が切れていても始まる
 *      - `revised` には、3回続けて依頼を出し、そのつど修正の実行が終わるのを待つ
 *      - `failedRevision` は、origin のブランチの履歴を書き換えてから依頼を出し、ブランチの食い違いで失敗するのを待つ
 * 3. 画面からの依頼に答えた後に、GitHub のコメントを受け取らせる
 *    - 偽の gh の置き場にコメントを書き、本番の決まりの2分が過ぎるまで待つ
 *    - サーバーを起動し直し、起動の直後の回で受け取らせて、修正の実行が終わるのを待つ
 *      - `merged` には、質問を2件（行コメントと会話）、1つの依頼として足す
 *      - `revised` には、質問を1件ずつ3回に分けて足し、受け取りが止まったことを API で確かめる
 * 4. マージする PR の参照に人のコミットを1つ足し、偽の gh の置き場に、その PR をマージ、もう1つを閉じたと書く
 * 5. 「ストア」の残りの項目、blog-api の項目、ほかの見本の項目を足す
 *    - store-site の初期設定の項目は、止める項目と進行中の項目を足す前に流し、設定のファイルを足して、確認待ちになるのを待つ
 *    - 偽の gh の置き場に、その PR を衝突していると書く
 * 6. サーバーを起動し直し、起動の直後の PR の取り込みで、完了と中止になるのを待ち、マージした PR の人のコミットが1つと数えられたことを API で確かめる
 *    - 初期設定の項目と、`conflict` に、PR が衝突している印が付くのも待つ
 *    - 閉じた PR の項目に、閉じた理由（方針違い）を付ける
 * 7. 失敗した項目をやり直し、自動進行を始める
 *    - やり直した項目は、もう一度失敗する
 *    - store-docs の項目に、設定のファイルがない印が付く
 *    - 設定の形が正しくない項目に、着手できない印が付く
 *    - store-mobile の項目に、push できない印が付く
 *    - store-admin の2項目を、動き出した後に一時停止と中止にする
 *    - store-admin の最後の項目が、進行中になるのを待つ
 *
 * 5 で最後の項目を保留にした後に、MCP の入口から、保留の項目を1件足す。「追加元」の行を撮るため。
 *
 * その後に、PR が衝突している実装の項目（`conflict`）を、最後に足す。ほかの項目の番号を、動かさないため。
 * 足す前に、着手できる待機中の項目を保留にし、この項目だけを先に流して確認待ちにする。PR を衝突していると書いて、保留を解く。
 * その次に、入力待ちの項目(`awaitingInput`)を足す。検証が通らず、問いを書いて入力待ちで止まる。`conflict` と同じ回に流す。
 * 最後に、変更は要らないと結論して手つかずで止まる項目を2つ足す(`unchangedStop` と `noChangeDone`)。どちらも入力待ちになり、後者は、人の操作として変更不要で完了にする。
 * 足すのは、レビューの項目の次なので、ほかの項目の番号を動かさない。
 * 番号は、Issue から足した項目より後にする。Issue から足した項目の番号を、動かさないため。
 *
 * 最後に、`revision` に GitHub のコメントを受け取らせ、続けて画面から修正の依頼を足す。
 * 止められるまで動く `running` が枠を取っているので、依頼は並んだまま残る。
 * 起動し直すと `running` を失うので、60秒ごとの取り込みの回を待って、コメントを受け取らせる。
 * 返す `startRevision` は、`running` を一時停止して枠を空け、並んでいる依頼を始めさせる。依頼の実行は、止められるまで動く。
 * 修正の実行が進行中の画面は、`running` と同時には作れないので、ほかの画面を撮り終えた後に呼ぶ。
 * 呼ぶと、修正の実行が枠を取った後に、`conflict` の衝突の解消を頼む。依頼は並んだまま残り、頼んだ後の知らせを撮れる。
 * 続けて、ファクトリーが止まって一時停止になった項目(`stopped`)を足す。枠が埋まっているので、自動進行が入っていても、再開されずに一時停止のまま残る。
 *
 * `conflict` を足した直後に、Issue からの追加を入れ、ラベルを付けた2つの Issue を、作業項目として足させる。「追加元」が GitHub の Issue の項目を撮るため。
 * 1つは、「ブログ」だけが登録したリポジトリの Issue で、プロダクトとリポジトリが決まる。
 * もう1つは、「ブログ」と「ストア」が同じラベルで分け合うリポジトリの Issue で、プロダクトが未定になる。
 * 足した2項目は、入力待ちの項目を先に流すため、保留にして待たせ、同じ回の後で保留を解く。
 * 止められるまで動く `running` が枠を取るので、保留を解いた後も、足した項目は待機中のまま残る。
 *
 * やり直すのは、起動し直して消えた利用の上限の状態を、もう一度受け取るため。失敗の項目の実行も2回になる。
 *
 * @param input `url` は今のサーバーの URL。`fakes` は偽物の置き場。`restart` はサーバーを起動し直し、新しい URL を返す。`markAsAudit` は、項目の追加元を `audit` に書き換える。`seedAuditHistory` は、過去の監査を、見本の DB に足す。`seedStatsHistory` は、過去の PR とレビューを、見本の DB に足す。`seedAuditableItem` は、完了して、まだ監査していない項目を、見本の DB に足し、その ID を返す。`seedStoppedItem` は、ファクトリーが止まって一時停止になった項目を、見本の DB に足す。`chooseRoutedPattern` は、待機中の項目に、ファクトリーが選んだ流れを書く。
 * @returns 最後のサーバーの URL と、置き場のパスを差し替える ID。
 */
export async function seedAndRun(input: {
  readonly url: string;
  readonly fakes: Fakes;
  readonly restart: () => Promise<string>;
  readonly markAsAudit: (workItemId: string) => void;
  readonly seedAuditHistory: () => void;
  readonly seedStatsHistory: () => void;
  readonly seedAuditableItem: (target: {
    readonly productId: string;
    readonly repository: string;
  }) => string;
  readonly seedStoppedItem: (target: {
    readonly id: string;
    readonly productId: string;
    readonly repository: string;
  }) => void;
  readonly chooseRoutedPattern: (
    workItemId: string,
    choice: RoutedChoice | null,
  ) => void;
}): Promise<{
  readonly url: string;
  readonly ids: SeededIds;
  readonly startRevision: () => Promise<void>;
}> {
  let url = input.url;
  // GitHub のコメントの時刻。サーバーが受け取りを始めた後で、受け取れるまで少し待てば足りる時刻にする。
  const commentSince = new Date().toISOString();
  // 作業項目にプロダクトを付けるので、プロダクトを先に登録する。
  const products = await seedProducts(url);
  // 登録の後に、store-mobile の権限を読むだけに下げる。着手の前の確かめで「リポジトリに push できません」の印が付く項目を撮るため。
  // 登録は確かめた結果を覚えないので、最初の着手の確かめで GitHub に問い合わせ、下げた権限に気づく。
  await Bun.write(
    repositoryOverridePath(input.fakes.ghState, "acme/store-mobile"),
    `${JSON.stringify({ viewerPermission: "READ" })}\n`,
  );
  const [emptyProduct, product, storeProduct] = products;
  if (
    emptyProduct === undefined ||
    product === undefined ||
    storeProduct === undefined
  ) {
    throw new Error("Expected at least three seeded products");
  }
  const productIds = new Map(products.map(({ name, id }) => [name, id]));
  const add = (item: SeedWorkItem) => addWorkItem(url, productIds, item);

  const review = await add(STORE_WORK_ITEMS.review);
  const merged = await add(STORE_WORK_ITEMS.merged);
  const closed = await add(STORE_WORK_ITEMS.closed);
  const failed = await add(STORE_WORK_ITEMS.failed);
  // 修正の依頼を出す3項目。PR まで進めてから、枠が空いているうちに依頼を出す。
  const revised = await add(STORE_WORK_ITEMS.revised);
  const failedRevision = await add(STORE_WORK_ITEMS.failedRevision);
  const revision = await add(STORE_WORK_ITEMS.revision);
  // ワークフローを書き換える項目も、自動進行を始める前に足す。枠は1つなので、「ストア」の4項目の後に流れ、push の前で止まる。
  // 一時停止の実行は枠を使わないので、後の段の着手を止めない。
  const ciFiles = await add(CI_FILES_WORK_ITEM);
  // 調査の項目も、自動進行を始める前に足す。PR を作らず、確認待ちで終わる。PR の確認待ちの上限には数えない。
  const investigation = await add(STORE_WORK_ITEMS.investigation);
  const investigationPlain = await add(STORE_WORK_ITEMS.investigationPlain);
  const investigationDone = await add(STORE_WORK_ITEMS.investigationDone);
  const investigationLong = await add(STORE_WORK_ITEMS.investigationLong);
  const investigationBroken = await add(STORE_WORK_ITEMS.investigationBroken);
  // 確認待ちが既定の上限(3)に届くと、4つ目に着手しないので、上限を上げる。
  await patchSettings(url, { reviewBacklogLimit: 20, autoRun: true });
  const settled = await waitFor(url, "the first runs to settle", [
    { label: "review item", id: review, status: "in_review" },
    { label: "merged item", id: merged, status: "in_review" },
    { label: "closed item", id: closed, status: "in_review" },
    { label: "failed item", id: failed, status: "failed" },
    { label: "item to revise", id: revised, status: "in_review" },
    {
      label: "item to fail a revision",
      id: failedRevision,
      status: "in_review",
    },
    { label: "item to wait for a revision", id: revision, status: "in_review" },
    {
      label: "item held for its workflow change",
      id: ciFiles,
      status: "paused",
      phase: "publishing",
    },
    { label: "investigation", id: investigation, status: "reported" },
    {
      label: "investigation without a shaped report",
      id: investigationPlain,
      status: "reported",
    },
    {
      label: "investigation to complete",
      id: investigationDone,
      status: "reported",
    },
    {
      label: "investigation whose report is cut",
      id: investigationLong,
      status: "reported",
    },
    {
      label: "investigation that cannot write a report",
      id: investigationBroken,
      status: "failed",
      phase: "reporting",
    },
  ]);
  await patchSettings(url, { autoRun: false });
  // 「ストア」の最初の項目が作った PR を、後で、ファクトリーがレビューする(`REVIEW_PULL_REQUESTS.findings`)。
  // 偽の gh は、PR の番号を作った順に振るので、リポジトリと番号が合っていなければ、2つの項目はリンクしない。
  const own = REVIEW_PULL_REQUESTS.findings;
  if (
    STORE_WORK_ITEMS.review.repository !== own.repository ||
    prNumberOf(settled, review) !== own.number
  ) {
    throw new Error(
      `Expected the pull request of the review item to be ${own.repository}#${own.number}, got ${STORE_WORK_ITEMS.review.repository}#${prNumberOf(settled, review)}`,
    );
  }
  // 結果を読んだ調査を、完了にする。完了の調査の「調査結果」のタブと、終了のタブの行を撮るため。
  await confirmInvestigation(url, investigationDone);
  // 修正の依頼は、枠が空いているうちに出す。依頼は、自動進行が切れていても始まる。
  for (const [index, content] of REVISION_REQUESTS.revised.entries()) {
    await requestAndWait(url, "revised item", revised, content, index + 1);
  }
  // PR のブランチの履歴を書き換えると、修正の実行は、エージェントを起こさずに、ブランチの食い違いで失敗する。
  const failedRevisionRun = await latestRunOf(url, failedRevision);
  await divergeBranch(
    input.fakes,
    STORE_WORK_ITEMS.failedRevision.repository,
    failedRevisionRun.branch,
  );
  await requestAndWait(
    url,
    "item whose revision fails",
    failedRevision,
    REVISION_REQUESTS.failedRevision,
    1,
  );
  // 後でマージされる項目には質問を、後で閉じられる項目には、見送られる頼みを出す。
  // どちらも、コミットを足さずに、答えだけで終わる。確認待ちに戻ってから、PR が終わる。
  await requestAndWait(
    url,
    "item to answer",
    merged,
    REVISION_REQUESTS.answered,
    1,
  );
  // GitHub のコメントは、サーバーを起動し直した直後の回で受け取らせる。60秒ごとの回を待たないため。
  // 受け取りを始めてから変わった項目はなく、止まっている実行もない。起動し直しても、実行を失わない。
  const receive = async (
    label: string,
    id: string,
    comments: readonly SeedGithubComment[],
    count: number,
  ) => {
    await writeComments(
      input.fakes,
      prNumberOf(settled, id),
      commentSince,
      comments,
    );
    url = await input.restart();
    await waitForRevisions(url, label, id, count);
    // 答えは、実行が終わった直後に GitHub へ返信される(偽の gh が受ける)。次に起動し直す前に、投稿が終わるのを待つ。
    await waitForPosts(url, label, id, comments.length);
  };
  // GitHub のコメントだけの依頼は、自動進行が切れていると始まらない。受け取らせる間は、自動進行を入れる。
  // 待機中の項目は、まだ足していないので、ほかの項目は始まらない。
  await patchSettings(url, { autoRun: true });
  // 質問に答えた項目に、GitHub の質問を足す。行コメントと会話のコメントが1つの依頼になり、どちらも答えで終わる。
  await receive(
    "item to answer GitHub comments",
    merged,
    GITHUB_COMMENTS.answered,
    2,
  );
  // 画面からの依頼を3回挟んだ項目に、GitHub の質問を3回続けて足す。続けて受け取った3回の後に、受け取りが止まる。
  // 1回目と3回目は返信が書かれ、2回目は、この Mac のメモのパスを案内するので、止められる。
  for (const count of [1, 2, 3]) {
    await receive(
      `GitHub comments ${count} of the revised item`,
      revised,
      GITHUB_COMMENTS.revised.slice(0, count),
      REVISION_REQUESTS.revised.length + count,
    );
  }
  const revisedIntake = await readIntake(url, revised);
  if (revisedIntake.commentIntake !== "paused_limit") {
    throw new Error(
      `Expected the comment intake of the revised item to pause, got ${revisedIntake.commentIntake}`,
    );
  }
  await patchSettings(url, { autoRun: false });
  await requestAndWait(
    url,
    "item to decline",
    closed,
    REVISION_REQUESTS.declined,
    1,
  );
  // 見送られる項目にも、GitHub の頼みを足す。見送りの答えは、この Mac のメモのパスを案内するので、ファクトリーが返信を止める。
  await patchSettings(url, { autoRun: true });
  await receive(
    "GitHub comment of the item to decline",
    closed,
    GITHUB_COMMENTS.declined,
    2,
  );
  await patchSettings(url, { autoRun: false });
  await assertReplyPosts(url, input.fakes, { merged, revised, closed });
  // マージした PR の参照に、人のコミットを1つ足す。起動し直した後の取り込みで、人のコミットを数えさせるため。
  // マージ済みと書く前に足す。書いた後だと、起動し直す前の取り込み(`PULL_REQUEST_INTERVAL_MS` ごと)が、足す前の参照を数えうるため。
  await addHumanCommit(
    input.fakes,
    STORE_WORK_ITEMS.merged.repository,
    prNumberOf(settled, merged),
  );
  await Bun.write(
    join(input.fakes.ghState, `pr-${prNumberOf(settled, merged)}`),
    "MERGED",
  );
  await Bun.write(
    join(input.fakes.ghState, `pr-${prNumberOf(settled, closed)}`),
    "CLOSED",
  );

  // 設定がない項目、設定の形が正しくない項目、push できない項目は、止める項目より上に足す。
  // 上から順に確かめるので、進行中の項目が枠を取る前に、印が付くため。
  const missingConfig = await add(STORE_WORK_ITEMS.missingConfig);
  const invalidConfig = await add(STORE_WORK_ITEMS.invalidConfig);
  const noPush = await add(STORE_WORK_ITEMS.noPush);
  // 初期設定の項目も、止める項目より上に足す。偽の claude が設定のファイルを足し、検証を通って、確認待ちになる。
  // 確認待ちの実行は枠を使わないので、後の段の着手を止めない。
  const setup = await add(STORE_WORK_ITEMS.setup);
  // 初期設定の項目だけを先に流して、確認待ちにする。PR の衝突の印は、PR の取り込みの回でしか付かない。
  // 後の起動し直しが最後なので、その直後の回に間に合わせるには、PR が先に要る。
  // 止める項目と進行中の項目は、まだ足していないので、ほかの項目は動かない。
  await patchSettings(url, { autoRun: true });
  const setupSettled = await waitFor(url, "the setup item to be in review", [
    { label: "setup item in review", id: setup, status: "in_review" },
  ]);
  await patchSettings(url, { autoRun: false });
  // 初期設定の項目の PR を、衝突しているものとして答えさせる。一覧の行と、状況のタブの知らせを撮るため。
  await Bun.write(
    join(input.fakes.ghState, `pr-${prNumberOf(setupSettled, setup)}`),
    "CONFLICTING",
  );
  // 一時停止と中止にする項目は、進行中のまま残す項目より上に足す。上から順に着手するので、先に動き出して止められるため。
  const paused = await add(STORE_WORK_ITEMS.paused);
  const canceled = await add(STORE_WORK_ITEMS.canceled);
  const running = await add(STORE_WORK_ITEMS.running);
  const others: string[] = [];
  for (const item of SEED_WORK_ITEMS) others.push(await add(item));
  const [workItem] = others;
  if (workItem === undefined) throw new Error("No work item to seed");
  // 最後の項目を保留にする。保留の区切りと、着手されない待機中の行を撮るため。
  const held = others.at(-1);
  if (held === undefined || held === workItem) {
    throw new Error("Expected a second work item to hold");
  }
  await postAction(url, held, "hold");
  // MCP の入口から、保留で1件足す。詳細の「追加元」の行を撮るため。最後に足すので、一覧の保留の区切りの末尾に並ぶ。
  const mcpItem = await addThroughMcp(url, MCP_WORK_ITEM);

  // PR が衝突している実装の項目は、最後に足す。ほかの項目の番号を、動かさないため。
  // 足す前に、着手できる待機中の項目を保留にする。この項目だけを先に流して、確認待ちにする(初期設定の項目と同じ)。
  // 保留を解くと、並びは保留にする前の位置のままなので、後の着手の順は変わらない。
  const startable = [
    paused,
    canceled,
    running,
    ...others.filter((id) => id !== held),
  ];
  for (const id of startable) {
    await postAction(url, id, "hold");
  }
  const conflict = await add(STORE_WORK_ITEMS.conflict);
  // Issue からの追加は、ここで入れる。足した2項目の番号は、この項目の次になり、入力待ちの項目の番号を、その後に回せる。
  // 自動進行は切れているので、足した項目は着手されない。入力待ちの項目を先に流すため、足した項目は、保留にして待たせる。
  const issueItems = await addIssueItems(url, input.fakes, product.id);
  const issueIds = [issueItems.decided, issueItems.undecided];
  for (const id of issueIds) {
    await postAction(url, id, "hold");
  }
  // 入力待ちの項目は、その次に足す。検証が通らず、問いを書いて止まる。止まった項目は枠を使わない。
  // 番号は、Issue から足した項目より後になる。Issue から足した項目の番号を、動かさないため。
  const awaitingInput = await add(STORE_WORK_ITEMS.awaitingInput);
  // PR のレビューは、その次に入れる。足した項目の番号は、入力待ちの項目の次になり、ほかの項目の番号を動かさない。
  // 足した項目は、待機中の列の最後に並ぶ。ほかの項目の後に、続けて着手される。
  // 「レビューの投稿」も一緒に入れる。投稿を入れた回より後に終わるレビューだけが、GitHub に書かれる。
  const reviewHeads = new Map<ReviewKey, PlacedReview>();
  await writeReviewPullRequests(input.fakes, POSTED_REVIEWS, reviewHeads);
  await writeReviewPullRequests(input.fakes, [], reviewHeads);
  await patchSettings(url, {
    pullRequestReview: true,
    pullRequestReviewPosting: true,
  });
  const postedItems = await waitForReviewItems(
    url,
    storeProduct.id,
    POSTED_REVIEWS,
  );
  const reviewItems = {
    findings: reviewItemOf(postedItems, "findings"),
    readOnly: reviewItemOf(postedItems, "readOnly"),
    waiting: reviewItemOf(postedItems, "waiting"),
    held: reviewItemOf(postedItems, "held"),
    factoryDraft: reviewItemOf(postedItems, "factoryDraft"),
    discarded: reviewItemOf(postedItems, "discarded"),
    stopped: reviewItemOf(postedItems, "stopped"),
    unconfirmed: reviewItemOf(postedItems, "unconfirmed"),
    clean: reviewItemOf(postedItems, "clean"),
  };
  // 変更は要らないと結論する2項目は、最後に足す。ほかの項目の番号を、動かさないため。
  const unchangedStop = await add(STORE_WORK_ITEMS.unchangedStop);
  const noChangeDone = await add(STORE_WORK_ITEMS.noChangeDone);
  // 同じ止まり方をする、Issue から足した2項目も、その次に足す。自動進行が切れているので、足した項目は、自動進行を始めるまで着手されない。
  const issueStops = await addIssueStopItems(url, input.fakes);
  // 閉じる語を書いて止まる項目は、最後に足す。
  const closingStop = await add(STORE_WORK_ITEMS.closingStop);
  // 検証が通らない失敗を、3つの項目で3回にそろえる項目も、最後に足す。改善の提案の元になる(`waitForImprovementProposal`)。
  const checksRepeat = await add(STORE_WORK_ITEMS.checksRepeat);
  // マージの後の CI を待つ項目と、CI が失敗した項目も、最後に足す。PR まで進めてから、マージしたものとして答えさせる。
  const postMergeWaiting = await add(STORE_WORK_ITEMS.postMergeWaiting);
  const postMergeFailed = await add(STORE_WORK_ITEMS.postMergeFailed);
  // 流れを誰が選んだかを撮る、Issue から足した4項目も、最後に足す。足した項目は保留にして、着手させない。
  const flowItems = await addIssueFlowItems(
    url,
    input.fakes,
    input.chooseRoutedPattern,
  );
  await patchSettings(url, { autoRun: true });
  const conflictSettled = await waitFor(
    url,
    "the implementation items to be in review and to wait for input",
    [
      {
        label: "item whose pull request is to conflict",
        id: conflict,
        status: "in_review",
      },
      {
        label: "item whose merge commit is to wait for its checks",
        id: postMergeWaiting,
        status: "in_review",
      },
      {
        label: "item whose merge commit is to fail its checks",
        id: postMergeFailed,
        status: "in_review",
      },
      {
        label: "item that waits for input",
        id: awaitingInput,
        status: "awaiting_input",
      },
      {
        label: "item that concluded no change is needed",
        id: unchangedStop,
        status: "awaiting_input",
      },
      {
        label: "item to complete without a change",
        id: noChangeDone,
        status: "awaiting_input",
      },
      {
        label: "item from an Issue that concluded no change is needed",
        id: issueStops.unchanged,
        status: "awaiting_input",
      },
      {
        label: "item from an Issue to complete without a change",
        id: issueStops.done,
        status: "awaiting_input",
      },
      {
        label: "item whose commit closes Issues",
        id: closingStop,
        status: "awaiting_input",
      },
      {
        label: "item whose checks fail without a question",
        id: checksRepeat,
        status: "awaiting_input",
      },
      {
        label: "review of a pull request of the viewer",
        id: reviewItems.findings,
        status: "reported",
      },
      {
        label: "review of a pull request from a fork",
        id: reviewItems.readOnly,
        status: "reported",
      },
      {
        label: "review of a pull request that waits for a draft",
        id: reviewItems.waiting,
        status: "reported",
      },
      {
        label: "review of a pull request that is held",
        id: reviewItems.held,
        status: "reported",
      },
      {
        label: "review of a pull request with a draft of the factory left",
        id: reviewItems.factoryDraft,
        status: "reported",
      },
      {
        label: "review whose draft is thrown away",
        id: reviewItems.discarded,
        status: "reported",
      },
      {
        label: "review that stopped before it ran the code",
        id: reviewItems.stopped,
        status: "reported",
      },
      {
        label: "review whose reads could not be confirmed",
        id: reviewItems.unconfirmed,
        status: "reported",
      },
      {
        label: "review that found nothing and was finished by the factory",
        id: reviewItems.clean,
        status: "done",
      },
    ],
  );
  // マージの後の CI を待つ項目と、CI が失敗した項目の PR を、マージしたものとして答えさせる。
  // 偽の gh は、マージのコミットのチェックを、語ごとに終わらない(`MERGED_PENDING`)か失敗(`MERGED_FAILED`)として答える。
  await Bun.write(
    join(
      input.fakes.ghState,
      `pr-${prNumberOf(conflictSettled, postMergeWaiting)}`,
    ),
    "MERGED_PENDING",
  );
  await Bun.write(
    join(
      input.fakes.ghState,
      `pr-${prNumberOf(conflictSettled, postMergeFailed)}`,
    ),
    "MERGED_FAILED",
  );
  // 確認待ちの上限(20)の枠を、後の段のために空ける。マージした PR の項目は、起動し直した直後の取り込みで、確認待ちを出る。
  // 数えているのは、マージした2つの項目と、マージされた `merged` と、閉じられた `closed` である。
  url = await input.restart();
  await waitFor(url, "the merged pull requests to be synced", [
    { label: "merged item", id: merged, status: "done" },
    { label: "closed item", id: closed, status: "canceled" },
    {
      label: "item that waits for the checks of its merge commit",
      id: postMergeWaiting,
      status: "merge_checking",
    },
    {
      label: "item whose merge commit failed its checks",
      id: postMergeFailed,
      status: "merge_checking",
    },
  ]);
  // PR 前のレビューの見本は、設定を入れた間に、この項目だけを流す。ほかの項目は、PR 前のレビューを受けない。
  // 保留にしていない待機中の項目は、この項目だけである。足すと、自動進行が入っているので、すぐ始まる。
  await patchSettings(url, { prePrReview: true });
  // この項目は、要件から始めるパターンでもある。要件を書いて、要件の門で止まるので、画面のボタンと同じ API で承認してから、実装に進める。
  // 承認は、画面が見せる要件の指紋を、読んで送る。承認した要件の受け入れ条件は、PR 前のレビューに渡る。
  const prePrReviewed = await add(STORE_WORK_ITEMS.prePrReviewed);
  await waitFor(url, "the item that waits for the check of its requirements", [
    {
      label: "item that waits for the check of its requirements",
      id: prePrReviewed,
      status: "paused",
      phase: "defining_requirements",
    },
  ]);
  await approveGate(url, prePrReviewed, "requirements");
  await waitFor(url, "the item with a review before its pull request", [
    {
      label: "item with a review before its pull request",
      id: prePrReviewed,
      status: "in_review",
    },
  ]);
  await patchSettings(url, { prePrReview: false });
  // 設計から始める項目の見本は、設計を書いて、設計の門で止まる。人が承認すると、実装に進み、確認待ちになる。
  // この項目だけ、モデルを選んだ間に流す。偽の claude は、この題の起動を、頼まれたモデルと違うモデルで動かす(`MODEL_MISMATCH_TITLE`)。
  // 状況のタブの回の見出しの下に、食い違いの1行が写る。
  const previousModel = await readAgentModel(url);
  await patchSettings(url, { agentModel: "opus" });
  let designFirst: string;
  try {
    designFirst = await add(STORE_WORK_ITEMS.designFirst);
    await waitFor(url, "the item that waits for the check of its design", [
      {
        label: "item that waits for the check of its design",
        id: designFirst,
        status: "paused",
        phase: "designing",
      },
    ]);
    // 承認は、画面のボタンと同じ API で押す。画面が見せる設計の指紋を、読んで送る。
    await approveGate(url, designFirst, "design");
    await waitFor(url, "the item that starts with a design", [
      {
        label: "item that starts with a design",
        id: designFirst,
        status: "in_review",
      },
    ]);
  } finally {
    await patchSettings(url, { agentModel: previousModel });
  }
  // 要件と設計の両方を書く項目は、要件を書いて、要件の門で止まる。承認すると、同じ実行が設計を書いて、設計の門で止まる。
  // 設計の門で止まったまま、人の承認を待つ。見本の流れの最後まで、承認しない。要件は、承認した後の行として、回に残る。
  // 止まった項目は、実行の枠を使わないので、後の段の着手を止めない。確認待ちの上限(20)には数える。
  const designGate = await add(STORE_WORK_ITEMS.designGate);
  await waitFor(url, "the item that waits at the gate after its requirements", [
    {
      label:
        "item that waits at the gate after its requirements, before its design",
      id: designGate,
      status: "paused",
      phase: "defining_requirements",
    },
  ]);
  await approveGate(url, designGate, "requirements");
  await waitFor(url, "the item that waits at the gate after its design", [
    {
      label: "item that waits at the gate after its design",
      id: designGate,
      status: "paused",
      phase: "designing",
    },
  ]);
  // 設計を書き直させた項目の見本は、設計の門で止まった設計を、人が注文を添えて書き直させる。書き直した設計の門で、承認しないまま残す。
  // 書き直させるのは、画面のボタンと同じ API である。新しい実行は、実行の枠が空くのを待ってから、設計を書き直す。
  const designRedone = await add(STORE_WORK_ITEMS.designRedone);
  await waitFor(url, "the item that waits for the check of its first design", [
    {
      label: "item that waits for the check of its first design",
      id: designRedone,
      status: "paused",
      phase: "designing",
    },
  ]);
  await redoDesign(url, designRedone, DESIGN_REDO_NOTE);
  await waitForRedoneDesign(url, designRedone);
  // 要件の門で止まった項目の見本は、要件を書いて、止まったまま、人の承認を待つ。見本の流れの最後まで、承認しない。
  // 確認待ちの上限(20)の枠は、これで使い切る。
  const requirementsGate = await add(STORE_WORK_ITEMS.requirementsGate);
  await waitFor(url, "the item that waits at the gate after its requirements", [
    {
      label: "item that waits at the gate after its requirements",
      id: requirementsGate,
      status: "paused",
      phase: "defining_requirements",
    },
  ]);
  // 決めることを開いたままにした Issue は、要件の門の項目の次に足す。確認待ちの上限は、要件の門の項目で使い切ったので、選ばれたパターンのまま、待機中で残る。
  // 最後に足すので、ほかの項目の番号は動かない。
  await addRoutedIssueItem(url, input.fakes);
  // 投稿が終わってから、投稿を切る。切ってから足すレビューは、投稿の記録を持たない。
  await waitForReviewPostStates(url, [
    [reviewItems.findings, "posted"],
    [reviewItems.readOnly, "posted_draft"],
    [reviewItems.waiting, "waiting_pending_review"],
    [reviewItems.held, "held"],
    [reviewItems.factoryDraft, "waiting_pending_review"],
    [reviewItems.discarded, "discarded"],
    [reviewItems.stopped, "posted"],
    [reviewItems.unconfirmed, "held"],
    [reviewItems.clean, "posted"],
  ]);
  // 指摘が元の項目の修正に渡り、直された後に、もう一度レビューされる。「自動進行」が入っている間に流す。
  await followFixOfFindings(url, {
    origin: review,
    review: reviewItems.findings,
  });
  await waitForFindingAnswers(url, input.fakes, review);
  // 再レビューの見本は、「レビューの投稿」が入っている間に作る。返信で始めるのは、GitHub に送ったレビューだけである。
  const rereviewItems = await addRereviews(
    url,
    input.fakes,
    storeProduct.id,
    reviewHeads,
    reviewItems.stopped,
  );
  await patchSettings(url, { pullRequestReviewPosting: false });
  // PR の取り込みの回は、レビューを入れ直すと流れる。
  await writeReviewPullRequests(input.fakes, ["off"], reviewHeads);
  await patchSettings(url, { pullRequestReview: false });
  await patchSettings(url, { pullRequestReview: true });
  const offItems = await waitForReviewItems(url, storeProduct.id, ["off"]);
  const reviewOff = reviewItemOf(offItems, "off");
  await waitFor(url, "the review that is not posted to be reported", [
    {
      label: "review while the posting is off",
      id: reviewOff,
      status: "reported",
    },
  ]);
  await patchSettings(url, { autoRun: false });
  // 再レビューを待つ項目と、PR がマージされて完了にした項目を作る。待機中の項目は、自動進行が切れているので、始まらない。
  await endReviews(url, input.fakes, reviewHeads, {
    waiting: reviewItems.waiting,
    ended: reviewItems.discarded,
    retried: reviewItems.held,
  });
  // 人が、変更不要で完了にする。完了の理由の帯を撮るため。もう1つは、入力待ちのまま残す(カードの2つのボタンを撮る)。
  await completeWithoutChange(url, noChangeDone, false);
  // Issue から足した項目は、元の Issue も閉じて完了にする。閉じ終わるまで待つ。もう1つは、入力待ちのまま残す(カードのチェックボックスを撮る)。
  await completeWithoutChange(url, issueStops.done, true);
  await waitForIssueClosed(url, issueStops.done);
  // 実装の項目の PR も、衝突しているものとして答えさせる。「衝突の解消を頼む」を撮るため。
  await Bun.write(
    join(input.fakes.ghState, `pr-${prNumberOf(conflictSettled, conflict)}`),
    "CONFLICTING",
  );
  // 保留を解くと、並びは保留にする前の位置のままなので、足した項目は、待機中の列の最後に戻る。
  for (const id of [...startable, ...issueIds]) {
    await postAction(url, id, "release");
  }

  // PR の状態は、起動の直後に取り込む。次の取り込みは `PULL_REQUEST_INTERVAL_MS` 後なので、起動し直して早める。
  url = await input.restart();
  const synced: readonly Expectation[] = [
    { label: "merged item", id: merged, status: "done" },
    { label: "closed item", id: closed, status: "canceled" },
    {
      label: "item that waits for the checks of its merge commit",
      id: postMergeWaiting,
      status: "merge_checking",
    },
    {
      label: "item whose merge commit failed its checks",
      id: postMergeFailed,
      status: "merge_checking",
    },
    {
      label: "setup item with a conflicting pull request",
      id: setup,
      status: "in_review",
      pullRequestConflicting: true,
    },
    {
      label: "implementation item with a conflicting pull request",
      id: conflict,
      status: "in_review",
      pullRequestConflicting: true,
    },
  ];
  await waitFor(url, "the pull requests to be synced", synced);

  // 数は、完了への移り変わりと同じトランザクションで書くので、完了が見えた時点で読める。
  await assertHumanCommitCounted(url);

  // マージの後の見張りは、サーバーの起動の直後に読む。上の起動では、マージを取り込む前に読み終わる。
  // マージを取り込んだ後に、もう一度起動し直して、マージのコミットのチェックを読ませる。
  // 衝突の印は、起動のたびに、取り込みの回が付け直す。
  url = await input.restart();
  await waitForPostMergeResults(url, {
    merged,
    failed: postMergeFailed,
    waiting: postMergeWaiting,
  });
  await waitFor(url, "the pull requests to be synced again", synced);

  // 起動の直後の回が、繰り返している失敗に、改善の提案を足す。store-api の、検証 `test` が通らなかった3つの項目が、元になる。
  // 足すのは保留の項目なので、自動進行が切れていても、入っていても、始まらない。最後に足す不具合の項目より先なので、その番号が1つ後になる。
  const improvement = await waitForImprovementProposal(url);

  // マージした PR の監査。設定を入れた直後の回が、完了した `merged` の PR を、調査の項目として足す。マージの後の CI の結果は、もう決まっている。
  // 偽の claude は、監査の題に、重さ付きの指摘を2件持つ報告を返す。自動進行を入れた後に、止められるまで動く `running` より先に着手させるため、列の先頭へ動かす。
  // 設定は、入れたまま残す。設定の画面(`/settings/github`)の行が、入った形で写る。
  await patchSettings(url, { mergedAudit: true });
  const audit = await waitForAudit(url);
  await moveAfter(url, audit, null);
  // 「問題なし」の監査。本物の足す回は、終わっていない監査があるうちは、次を足さないので、足した後に、ふつうの調査の項目の追加元を `audit` に書き換える。
  // 偽の claude は、この題に「問題なし」の報告を返す。サーバーは、確認待ちを通さずに完了にする。
  // 終わっていない監査が1件あるうちは、足す回が動かないので、本物の監査より先には足せない。
  const auditClean = await add(STORE_WORK_ITEMS.auditClean);
  input.markAsAudit(auditClean);
  await moveAfter(url, auditClean, null);
  // ファクトリー側の指摘だけの監査。「問題なし」の監査と同じく、追加元を書き換えて足す。
  // 偽の claude は、本物の監査が挙げた案と同じ題の案を返す。案の番号を動かさないため、本物の監査の後に着手させる。
  // サーバーは、指摘を改善案に記録して、確認待ちを通さずに完了にする。
  const auditRecorded = await add(STORE_WORK_ITEMS.auditRecorded);
  input.markAsAudit(auditRecorded);
  await moveAfter(url, auditRecorded, audit);

  // 閉じた PR の回に、閉じた理由を付ける。状況のタブで、選んだ見た目を撮るため。
  const closedRunId = await pullRequestRunIdOf(url, closed);
  await expectStatus(
    apiOf(url)["work-items"][":id"].runs[":runId"].$patch({
      param: { id: closed, runId: closedRunId },
      json: { closeReason: "approach" },
    }),
    204,
    `PATCH the run of ${closed}`,
  );

  await postAction(url, failed, "retry");
  await patchSettings(url, { autoRun: true });
  // 止める項目は、エージェントが実装に入ってから止める。実装の段階で止まった画面を撮るため。
  await waitFor(url, "the item to pause to start", [
    {
      label: "item to pause",
      id: paused,
      status: "running",
      phase: "implementing",
    },
  ]);
  await waitForAgentInit(url, paused);
  await postAction(url, paused, "pause");
  await waitFor(url, "the item to cancel to start", [
    {
      label: "item to cancel",
      id: canceled,
      status: "running",
      phase: "implementing",
    },
  ]);
  await waitForAgentInit(url, canceled);
  await postAction(url, canceled, "cancel");
  await waitFor(url, "the last runs to start", [
    { label: "failed item", id: failed, status: "failed" },
    {
      label: "item whose repository has no config file",
      id: missingConfig,
      status: "todo",
      startBlocker: "missing_config",
    },
    {
      label: "item with a malformed config",
      id: invalidConfig,
      status: "todo",
      startBlocker: "invalid_config",
    },
    {
      label: "item that cannot push",
      id: noPush,
      status: "todo",
      startBlocker: "no_push",
    },
    { label: "setup item in review", id: setup, status: "in_review" },
    { label: "paused item", id: paused, status: "paused" },
    {
      label: "item held for its workflow change",
      id: ciFiles,
      status: "paused",
      phase: "publishing",
    },
    { label: "canceled item", id: canceled, status: "canceled" },
    { label: "held item", id: held, status: "on_hold" },
    { label: "item added through MCP", id: mcpItem, status: "on_hold" },
    { label: "improvement proposal", id: improvement, status: "on_hold" },
    { label: "audit", id: audit, status: "reported" },
    { label: "audit with no problem", id: auditClean, status: "done" },
    {
      label: "audit with recorded findings",
      id: auditRecorded,
      status: "done",
    },
    {
      label: "running item",
      id: running,
      status: "running",
      phase: "implementing",
    },
  ]);

  // 本物の監査が案を2つ挙げた後に、過去の監査を足す。改善案の画面に、回数の違う案と、扱いを決めた案が並ぶ。
  // 足すのは、完了した項目なので、ほかの一覧の状態は変えない。
  input.seedAuditHistory();

  // 改善案の作業項目の行き先を、「ブログ」の blog-web にする。設定の画面(`/settings/github`)の行が、選んだ値で写る。
  // 見本の案の扱いは、DB に直に書いた値で、作業項目は足さない。対応するにして、結んだ項目がない案(#3)は、そのまま残り、「作業項目を足す」のボタンが写る。
  // `--serve` の見本では、未決の案を「対応する」にすると、この行き先に作業項目ができる。
  await patchSettings(url, {
    auditItemDestination: {
      productId: product.id,
      repository: "acme/blog-web",
    },
  });

  // 見本の流れの活動は、すべて今日の区切りに入る。統計の推移に、折れ線と小さな推移を描くため、過去の PR とレビューを足す(`stats-fixtures.ts`)。
  // 足す項目は、削除の印を付けるので、ほかの一覧の状態は変えない。
  input.seedStatsHistory();

  // 止められるまで動く `running` が枠を取っているので、依頼は並んだまま残る。
  // 先に、GitHub のコメントを受け取らせる。行コメントと会話のコメントが、1つの並んだ依頼になる。
  // サーバーは起動し直さない。止められるまで動く `running` を、失わないため。60秒ごとの回を待つ。
  await writeComments(
    input.fakes,
    prNumberOf(settled, revision),
    commentSince,
    GITHUB_COMMENTS.revision,
  );
  await waitForQueuedEntries(
    url,
    "the GitHub comments to queue",
    revision,
    GITHUB_COMMENTS.revision.length,
  );
  // 並んだ依頼に、画面から打った中身を足す。同じ依頼に、中身が並ぶ。
  await requestChange(url, revision, REVISION_REQUESTS.revision);
  await waitForQueuedEntries(
    url,
    "the screen request to join the queued request",
    revision,
    GITHUB_COMMENTS.revision.length + 1,
  );
  // 依頼が並んだことを、一覧で確かめる。確認待ちのまま、修正待ちの印が付く。
  await waitFor(url, "the change request to queue", [
    { label: "item with a queued request", id: revision, status: "in_review" },
  ]);

  // 枠を空けて、並んでいる依頼を始めさせる。依頼の実行は、置き場の印があるので、止められるまで動く。
  // 修正の依頼は、待機中の項目より先に始まる。
  const startRevision = async () => {
    await Bun.write(join(input.fakes.claudeState, REVISION_SLEEP_FILE), "");
    await postAction(url, running, "pause");
    await waitFor(url, "the revision run to start", [
      {
        label: "item under revision",
        id: revision,
        status: "running",
        phase: "implementing",
      },
    ]);
    // 修正の実行が枠を取っているので、衝突の解消の依頼は並んだまま残る。頼んだ後の知らせを撮るため。
    await postAction(url, conflict, "conflict-resolution");
    await waitForQueuedEntries(
      url,
      "the conflict resolution to queue",
      conflict,
      1,
    );
    // ファクトリーが止まって一時停止になった項目は、修正の実行が枠を取っている間に足す。
    // 枠が空いている間に足すと、自動進行が入っているので、足した直後に再開し、一時停止の画面が残らない。
    // 再開は、並んでいる依頼より先に枠を取るので、足すのは、依頼の実行が始まった後にする。
    input.seedStoppedItem({
      id: stopped,
      productId: storeProduct.id,
      repository: STORE_WORK_ITEMS.revised.repository,
    });
  };

  // ファクトリーが止まって一時停止になった項目の ID。足すのは `startRevision` なので、先に決める。
  const stopped = Bun.randomUUIDv7();

  // 後から不具合が見つかった項目。完了した `merged` を原因の項目として結んだ不具合の項目を、最後に足す。ほかの項目の番号を動かさないため。
  // 保留で足すので、着手しない。結びは、画面と同じ API の本文(`causedBy`)で送る。
  const defect = await add({ ...STORE_WORK_ITEMS.defect, causedBy: merged });

  // 監査を頼める項目。本物の監査と、過去の監査の見本が、PR の実行を使い終えた後に足す。マージが期間の外にあるので、本物の監査は、後の回でも使わない。
  // 最後に足すので、ほかの項目の番号を動かさない。
  const auditable = input.seedAuditableItem({
    productId: storeProduct.id,
    repository: STORE_WORK_ITEMS.merged.repository,
  });

  return {
    url,
    startRevision,
    ids: {
      workItem,
      causeItem: merged,
      auditableItem: auditable,
      stoppedItem: stopped,
      defectItem: defect,
      product: product.id,
      emptyProduct: emptyProduct.id,
      storeProduct: storeProduct.id,
      failedItem: failed,
      reviewItem: review,
      runningItem: running,
      blockedItem: missingConfig,
      invalidConfigItem: invalidConfig,
      noPushItem: noPush,
      setupItem: setup,
      ciFilesItem: ciFiles,
      pausedItem: paused,
      canceledItem: canceled,
      closedItem: closed,
      mcpItem,
      improvementItem: improvement,
      auditItem: audit,
      auditCleanItem: auditClean,
      auditRecordedItem: auditRecorded,
      issueItem: issueItems.decided,
      issueUndecidedItem: issueItems.undecided,
      issueClosedItem: issueItems.closed,
      answeredItem: merged,
      declinedItem: closed,
      revisedItem: revised,
      failedRevisionItem: failedRevision,
      revisionItem: revision,
      investigationItem: investigation,
      investigationPlainItem: investigationPlain,
      investigationDoneItem: investigationDone,
      investigationLongItem: investigationLong,
      investigationBrokenItem: investigationBroken,
      conflictItem: conflict,
      postMergeWaitingItem: postMergeWaiting,
      postMergeFailedItem: postMergeFailed,
      prePrReviewItem: prePrReviewed,
      requirementsGateItem: requirementsGate,
      designFirstItem: designFirst,
      designGateItem: designGate,
      designRedoneItem: designRedone,
      awaitingInputItem: awaitingInput,
      checksRepeatItem: checksRepeat,
      closingStopItem: closingStop,
      unchangedStopItem: unchangedStop,
      noChangeDoneItem: noChangeDone,
      issueUnchangedStopItem: issueStops.unchanged,
      issueNoChangeDoneItem: issueStops.done,
      flowChosenItem: flowItems.chosen,
      flowNoReasonItem: flowItems.noReason,
      flowUnjudgedItem: flowItems.unjudged,
      flowHumanItem: flowItems.human,
      flowJudgedNothingItem: flowItems.judgedNothing,
      reviewResultItem: reviewItems.findings,
      reviewReadOnlyItem: reviewItems.readOnly,
      reviewWaitingItem: reviewItems.waiting,
      reviewHeldItem: reviewItems.held,
      reviewFactoryDraftItem: reviewItems.factoryDraft,
      reviewDiscardedItem: reviewItems.discarded,
      reviewStoppedItem: reviewItems.stopped,
      reviewUnconfirmedItem: reviewItems.unconfirmed,
      reviewCleanItem: reviewItems.clean,
      reviewCappedItem: rereviewItems.capped,
      reviewOffItem: reviewOff,
    },
  };
}
