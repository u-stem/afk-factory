/**
 * タスクに付けた画像の見本。
 *
 * 画像を2枚付けたタスクと、Issue の画像を1枚も取り込めなかったタスクを1つずつ足す。
 * 画像のファイル(`item-image-wide.png` と `item-image-tall.png`)は、作り物のカートの画面を写した、小さい PNG である。
 */

import { join } from "node:path";

import {
  workItemImageFailures,
  workItemImages,
} from "@/server/infrastructure/db/schema";

import { type ShowcaseContext, stableId } from "./context";

/** 画像を付けた見本のタスクの題。 */
export const IMAGES_TITLE = "カートの合計からクーポンの分が引かれない";

const IMAGE_FILES = ["item-image-wide.png", "item-image-tall.png"] as const;

/**
 * 画像の見本のタスクを足す。
 *
 * @param context 見本を書く道具。
 */
export async function seedItemImages(context: ShowcaseContext): Promise<void> {
  const { addItem, db } = context;
  const itemId = addItem("with-images", {
    title: IMAGES_TITLE,
    kind: "bug",
    description:
      "クーポンを使っても、合計が変わらない。広い画面と狭い画面のどちらでも起きる。",
    product: "store",
    createdAgoMinutes: 60 * 13,
  });
  for (const [position, file] of IMAGE_FILES.entries()) {
    const data = Buffer.from(
      await Bun.file(join(import.meta.dir, file)).arrayBuffer(),
    );
    db.insert(workItemImages)
      .values({
        id: stableId("image", file),
        workItemId: itemId,
        position,
        mediaType: "image/png",
        byteSize: data.byteLength,
        data,
        createdAt: context.ago(60 * 13),
      })
      .run();
  }
  db.insert(workItemImageFailures)
    .values([
      { workItemId: itemId, reason: "too_large", count: 1 },
      { workItemId: itemId, reason: "not_attachment", count: 1 },
    ])
    .run();

  const failedId = addItem("images-failed", {
    title: "注文の一覧の日付がずれて見える",
    kind: "bug",
    description: "前の日の日付で出る。",
    product: "store",
    createdAgoMinutes: 60 * 14,
  });
  db.insert(workItemImageFailures)
    .values({ workItemId: failedId, reason: "fetch_failed", count: 2 })
    .run();
}
