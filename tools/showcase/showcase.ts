/**
 * 画面の状態を、DB に直に書いて作る「見本」。
 *
 * パイプラインを流さずに、サーバーの保存先を通して行を書くので、数秒で終わる。
 * 見本を開くサーバーは、自動実行を切にして起動する。そのため、見本のタスクに着手しない。
 * `bun preview` が開いて画面を見るのに使う。
 *
 * 見本で作れない状態は、`docs/development/preview.md` の「見せられないもの」にある。
 */

import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { seedFailures } from "@tools/showcase/failure-fixtures";
import { seedStatsHistory } from "@tools/showcase/stats-fixtures";

import { openDatabase } from "@/server/infrastructure/db/open-database";

import { seedAway } from "./away";
import { seedCiFiles } from "./ci-files";
import { createContext, type ShowcaseIds } from "./context";
import { seedFailedCi } from "./failed-ci";
import { seedFindingFixWait } from "./finding-fix-wait";
import { seedGates } from "./gates";
import { seedImplementation } from "./implementation";
import { seedIntake } from "./issues";
import { seedItemImages } from "./item-images";
import { seedItemOverview } from "./item-overview";
import { seedLaunches } from "./launches";
import { type ShowcasePath, showcasePaths } from "./paths";
import { seedProducts, seedScheduledChecks, seedSettings } from "./products";
import { seedRecordings } from "./recordings";
import { seedResults } from "./results";
import { seedReviews } from "./reviews";
import { seedRevisions } from "./revisions";
import { seedSandboxes } from "./sandboxes";
import { seedScreenshots } from "./screenshots";
import { seedSkippedRereview } from "./skipped-rereview";
import { seedSplits } from "./splits";
import { seedStops } from "./stops";

/** 見本を作った場所。 */
export type ShowcasePlaces = {
  /** 見本の DB のパス。 */
  readonly databasePath: string;
  /** `AFKTORY_DATA_DIR` に渡すフォルダ。 */
  readonly dataDir: string;
  /** `XDG_DATA_HOME` に渡すフォルダ。 */
  readonly xdgDir: string;
};

/** 作った見本。 */
export type Showcase = {
  readonly places: ShowcasePlaces;
  readonly ids: ShowcaseIds;
  /** 開ける画面のパス。足したものから導く。 */
  readonly paths: readonly ShowcasePath[];
};

/**
 * 見本の場所を決める。フォルダは作らない。
 *
 * @param root 見本を置く、新しい一時フォルダ。
 * @returns DB、データの置き場、ログインのフォルダの場所。
 */
export function showcasePlaces(root: string): ShowcasePlaces {
  return {
    databasePath: join(root, "afktory.db"),
    dataDir: join(root, "data"),
    xdgDir: join(root, "xdg"),
  };
}

/**
 * 見本を作る。DB にマイグレーションを当て、プロダクトとタスクと実行を足し、実行の出力のファイルを書く。
 *
 * 時刻は、すべて `now` から遡って決める。サーバーが起動のときに、削除から30日を過ぎた行を消すため、
 * 今の時刻を渡す。
 *
 * @param root 見本を置く、新しい一時フォルダ。DB とデータの置き場を、この中に作る。
 * @param now 見本の基準の時刻。
 * @returns 見本の場所と、足したものの ID。
 */
export async function buildShowcase(
  root: string,
  now: Date,
): Promise<Showcase> {
  const places = showcasePlaces(root);
  await mkdir(join(places.dataDir, "runs"), { recursive: true });
  await mkdir(places.xdgDir, { recursive: true });
  const db = openDatabase(places.databasePath, { backup: false });
  try {
    const context = createContext({
      db,
      now,
      runsDir: join(places.dataDir, "runs"),
    });
    seedProducts(context);
    seedSettings(context);
    await seedImplementation(context);
    seedLaunches(context);
    await seedStops(context);
    await seedRevisions(context);
    await seedRecordings(context);
    await seedItemImages(context);
    seedItemOverview(context);
    seedResults(context);
    seedGates(context);
    seedSplits(context);
    // サブタスクの実行に画像を足すので、サブタスクの後に書く。
    await seedScreenshots(context);
    seedIntake(context);
    seedReviews(context);
    seedSkippedRereview(context);
    seedFindingFixWait(context);
    seedFailedCi(context);
    // 画面を開くたびに複製から差分を読むタスクなので、データの置き場の複製も作る。
    await seedCiFiles(context, join(places.dataDir, "repos"));
    seedScheduledChecks(context);
    seedSandboxes(context);
    // 過去の PR とレビューと止まった実行。統計の推移を描くために、今から遡る日に足す。
    seedStatsHistory(context.db, now);
    // 内部エラーと、サーバーの起動の記録。統計の「失敗」のタブに出す。
    seedFailures(context.db, now);
    // 終えた離席。離れていた間に進んだタスクを足すので、ほかの見本が足し終えた後に書く。
    seedAway(context);
    return { places, ids: context.ids, paths: showcasePaths(context) };
  } finally {
    db.$client.close();
  }
}
