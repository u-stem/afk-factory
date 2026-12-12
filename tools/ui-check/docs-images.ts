/**
 * 画面の文書(`docs/ui/`)に残す画像の一式と、その大きさの上限。
 *
 * 残す画像は、ここだけで決める。撮り直す(`--update-docs`)も、古さを調べる(`--check-docs`)も、この一式を撮る。
 * 文書への埋め込みと、上限の検査は `docs-images.medium.test.ts` が確かめる。
 */
import type { AccentId } from "@/client/lib/accent";
import type { Theme } from "@/client/lib/theme";

import {
  AWAITING_INPUT_RUNS_PATH,
  FAILED_RUNS_PATH,
  INVESTIGATION_RESULT_PATH,
  ISSUE_NO_CHANGE_DONE_RUNS_PATH,
  ISSUE_UNCHANGED_STOP_RUNS_PATH,
  NO_CHANGE_DONE_RUNS_PATH,
  type Opener,
  PRODUCT_PATH,
  PRODUCT_SETTINGS_PATH,
  REVIEW_HELD_RESULT_PATH,
  REVIEW_ITEM_PATH,
  REVIEW_LOG_PATH,
  REVIEW_READ_ONLY_RESULT_PATH,
  REVIEW_RESULT_PATH,
  REVIEW_RESULT_RUNS_PATH,
  REVISION_RUNS_PATH,
  type Scenario,
  scenarioName,
  UNCHANGED_STOP_RUNS_PATH,
} from "./scenarios";

/** 残す画像の置き場。リポジトリのルートからのパス。 */
export const DOC_IMAGES_DIR = "docs/ui/images";

/** 残す画像の拡張子。 */
export const DOC_IMAGE_EXTENSION = ".webp";

// 上限は、画像が増えるたびに、リポジトリの履歴が大きくなることを防ぐためにある。
// 画像は撮り直すたびに新しい塊として履歴に残り、消せないため、1 枚と全体のどちらにも上限を置く。
// 超えたら、画像を減らすか、切り出して小さくする。上限を上げるのは最後にする。

/** 1 枚の画像の大きさの上限(バイト)。 */
export const MAX_IMAGE_BYTES = 400 * 1024;

/** 残す画像すべての大きさの合計の上限(バイト)。 */
export const MAX_TOTAL_BYTES = 2 * 1024 * 1024;

/** 残す画像 1 枚の条件。 */
export type DocImage = {
  /** ファイル名(拡張子なし)。画面の文書が、この名前で埋め込む。 */
  readonly name: string;
  /** 撮る画面の置き場のパス。 */
  readonly path: Scenario["path"];
  /** 撮る前にページで行う操作。省くと、開いたままを撮る。 */
  readonly opener?: Opener;
  readonly theme: Theme;
  readonly accent: AccentId;
  readonly width: number;
  /**
   * 撮った画像のうち、この要素の範囲だけを残す。
   *
   * 範囲は、撮る直前にページで測る。値は CSS セレクタで、最初に合った要素を使う。
   */
  readonly cropTo?: string;
};

// 画面の本文の枠。サイドバーを除く。詳細の画像は、サイドバーを含めずに、詳細の画面だけを残す(同じサイドバーが全部の画像に並ぶと、画像の合計の大きさが上限に近づくため)。
const INSET_SELECTOR = '[data-slot="sidebar-inset"]';

// サイドバーの外枠。画面の左に固定され、高さは画面いっぱいになる。
const SIDEBAR_SELECTOR = '[data-slot="sidebar-container"]';

/** 画面の文書に残す画像の一式。ファイル名の順ではなく、文書に出る順に並べる。 */
export const DOC_IMAGES: readonly DocImage[] = [
  {
    name: "list",
    path: "/attention",
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  {
    name: "list-auto",
    path: "/auto",
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  {
    name: "list-held",
    path: "/held",
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  {
    name: "list-done",
    path: "/done",
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  {
    name: "list-mobile",
    path: "/auto",
    theme: "light",
    accent: "blue",
    width: 390,
  },
  {
    name: "list-dark",
    path: "/attention",
    theme: "dark",
    accent: "blue",
    width: 1280,
  },
  {
    name: "detail",
    path: REVIEW_ITEM_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-runs",
    path: FAILED_RUNS_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-input-request",
    path: AWAITING_INPUT_RUNS_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-input-request-unchanged",
    path: UNCHANGED_STOP_RUNS_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-done-no-change",
    path: NO_CHANGE_DONE_RUNS_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-input-request-issue",
    path: ISSUE_UNCHANGED_STOP_RUNS_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-done-issue-closed",
    path: ISSUE_NO_CHANGE_DONE_RUNS_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-runs-revision",
    path: REVISION_RUNS_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-result",
    path: INVESTIGATION_RESULT_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-review-result",
    path: REVIEW_RESULT_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-review-result-read-only",
    path: REVIEW_READ_ONLY_RESULT_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-review-result-held",
    path: REVIEW_HELD_RESULT_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-runs-review-handoff",
    path: REVIEW_RESULT_RUNS_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "detail-log",
    path: REVIEW_LOG_PATH,
    opener: "log-open-tool",
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: INSET_SELECTOR,
  },
  {
    name: "products",
    path: PRODUCT_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  {
    name: "product-settings",
    path: PRODUCT_SETTINGS_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  {
    name: "settings-appearance",
    path: "/settings",
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  {
    name: "settings-agent",
    path: "/settings/agent",
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  {
    name: "settings-github",
    path: "/settings/github",
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  {
    name: "settings-notifications",
    path: "/settings/notifications",
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  {
    name: "settings-mcp",
    path: "/settings/mcp",
    theme: "light",
    accent: "blue",
    width: 1280,
  },
  // 画面の高さに収まる短いページから切り出す。長い一覧から切り出すと、サイドバーの上と下の間が、ページの長さだけ空くため。
  {
    name: "sidebar",
    path: REVIEW_ITEM_PATH,
    theme: "light",
    accent: "blue",
    width: 1280,
    cropTo: SIDEBAR_SELECTOR,
  },
];

// 見本を登録した後の画面を撮る。残す画像は、0 件の表示を含まない。
function scenarioOf(image: DocImage): Scenario {
  const { path, opener, theme, accent, width } = image;
  return {
    path,
    ...(opener === undefined ? {} : { opener }),
    theme,
    accent,
    width,
    data: "seeded",
  };
}

/**
 * 残す画像を撮るための、撮影の条件を作る。
 *
 * 同じ条件で撮る画像(一覧とサイドバーなど)は、1 回だけ撮る。
 *
 * @param images 残す画像の一式。
 * @returns 撮る順に並べた条件。重複はない。
 */
export function docImageScenarios(
  images: readonly DocImage[] = DOC_IMAGES,
): Scenario[] {
  const byName = new Map<string, Scenario>();
  for (const image of images) {
    const scenario = scenarioOf(image);
    byName.set(scenarioName(scenario), scenario);
  }
  return [...byName.values()];
}

/**
 * ある撮影の条件で撮った画像について、ページで測る要素のセレクタを返す。
 *
 * @param scenario 撮影の条件。
 * @param images 残す画像の一式。
 * @returns 切り出しに使うセレクタ。重複はない。
 */
export function selectorsFor(
  scenario: Scenario,
  images: readonly DocImage[] = DOC_IMAGES,
): string[] {
  const name = scenarioName(scenario);
  const selectors = images
    .filter((image) => scenarioName(scenarioOf(image)) === name)
    .flatMap((image) => (image.cropTo === undefined ? [] : [image.cropTo]));
  return [...new Set(selectors)];
}

/**
 * 残す画像を撮った画像から作るときの、元になる撮影の名前を返す。
 *
 * @param image 残す画像。
 * @returns `scenarioName` が返す、撮った画像の名前。
 */
export function sourceNameOf(image: DocImage): string {
  return scenarioName(scenarioOf(image));
}
