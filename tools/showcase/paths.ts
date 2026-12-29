/**
 * 見本で開ける画面のパス。
 *
 * 足したタスクとプロダクトから導く。タスクごとに、説明と状況のタブを開き、実行があれば作業ログのタブ、
 * 調査とレビューなら結果のタブも開く。表を別に持たないので、見本にタスクを足すと、開く画面も増える。
 */

import { basename, join } from "node:path";

import { flowOf } from "@/server/domain/work-item";

import type { ShowcaseContext } from "./context";

/** 置き場のパスと、見本の ID に差し替えたパス。 */
export type ShowcasePath = {
  /** タスクやプロダクトの鍵を使った置き場のパス(`/items/:review/runs`)。 */
  readonly template: string;
  /** ID に差し替えたパス。 */
  readonly path: string;
};

// タスクやプロダクトによらず開く画面。
const FIXED_PATHS = [
  "/",
  "/menu",
  "/history",
  "/stats/pull-requests",
  "/stats/pull-requests?period=7d",
  "/stats/pull-requests?period=12w",
  "/stats/reviews",
  "/stats/changes",
  "/stats/models",
  "/stats/audits",
  "/stats/failures",
  "/proposals",
  // 提案の詳細。重大、見送った、修正後に繰り返し、タスクにしたの4つ(`audit-fixtures.ts`)。
  "/proposals/1",
  "/proposals/4",
  "/proposals/5",
  "/proposals/7",
  // 不具合の詳細。見送ったものと、まだ決めていないもの。
  "/proposals/defects/2",
  "/proposals/defects/3",
  "/scheduled-checks",
  // 見本が持つ、終えた離席の要約(`away.ts`)。
  "/welcome-back",
  "/settings",
  "/settings/general",
  "/settings/devices",
  "/settings/work",
  "/settings/review",
  "/settings/limits",
  "/settings/github",
  "/settings/mcp",
  "/nope",
] as const;

// 「ドキュメント」のページ。文書のファイルから作るので、ページを足すと、開く画面も増える。
// 画面のページの一覧と同じであることは、`tools/doc-check/guide-pages.medium.test.ts` が確かめる。
const GUIDE = join(import.meta.dir, "..", "..", "docs", "guide");
const DOC_PATHS = Array.from(new Bun.Glob("*.md").scanSync({ cwd: GUIDE }))
  .toSorted()
  .map((file) => `/docs/${basename(file, ".md")}`);

// プロダクトごとに開く画面の、プロダクトの鍵より後ろの部分。
const PRODUCT_SUFFIXES = ["", "/history", "/settings"] as const;

/**
 * 見本で開ける画面のパスを、足したものから導く。
 *
 * @param context 見本を書いた道具。足したタスクとプロダクトを持つ。
 * @returns 置き場のパスと、ID に差し替えたパスの並び。
 */
export function showcasePaths(context: ShowcaseContext): ShowcasePath[] {
  const paths: ShowcasePath[] = [...FIXED_PATHS, ...DOC_PATHS].map((path) => ({
    template: path,
    path,
  }));
  for (const [key, id] of Object.entries(context.ids.products)) {
    for (const suffix of PRODUCT_SUFFIXES) {
      paths.push({
        template: `/products/:${key}${suffix}`,
        path: `/products/${id}${suffix}`,
      });
    }
  }
  for (const [key, id] of Object.entries(context.ids.items)) {
    const item = context.items.findById(id);
    if (item === undefined) throw new Error(`No work item ${id}`);
    // 状況のタブは、実行がなくても開ける。着手できない理由や、元の Issue の変化を、知らせの帯が伝える。
    const tabs = ["", "/runs"];
    // 結果と作業ログは、実行がなければ、空の画面になる。
    if (context.runs.countByWorkItem(id) > 0) {
      const flow = flowOf(item.kind);
      if (flow === "investigation" || flow === "review") tabs.push("/result");
      tabs.push("/log");
    }
    for (const tab of tabs) {
      paths.push({
        template: `/items/:${key}${tab}`,
        path: `/items/${id}${tab}`,
      });
    }
  }
  return paths;
}
