import { and, asc, eq } from "drizzle-orm";

import type { WorkItemImageRepository } from "@/server/application/ports/work-item-image-repository";
import {
  type ImageMediaType,
  isImageFailureReason,
  isImageMediaType,
} from "@/server/domain/work-item-image";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  workItemImageFailures,
  workItemImages,
} from "@/server/infrastructure/db/schema";

function mediaTypeOf(id: string, value: string): ImageMediaType {
  if (!isImageMediaType(value)) {
    throw new Error(`The image ${id} has an unknown media type`);
  }
  return value;
}

/**
 * SQLite に保存する `WorkItemImageRepository` を作る。
 *
 * 書くのは、項目を足す処理(`insertWorkItem`)だけである。
 *
 * @param db `openDatabase` で開いた接続。
 * @returns 作業項目の画像の保存先。
 */
export function createSqliteWorkItemImageRepository(
  db: AppDatabase,
): WorkItemImageRepository {
  const isImageOf = (workItemId: string, imageId: string) =>
    and(
      eq(workItemImages.id, imageId),
      eq(workItemImages.workItemId, workItemId),
    );
  return {
    list(workItemId) {
      // 中身(`data`)は選ばない。詳細は数秒ごとに読み直されるため。
      return db
        .select({
          id: workItemImages.id,
          mediaType: workItemImages.mediaType,
          byteSize: workItemImages.byteSize,
        })
        .from(workItemImages)
        .where(eq(workItemImages.workItemId, workItemId))
        .orderBy(asc(workItemImages.position))
        .all()
        .map((row) => ({
          ...row,
          mediaType: mediaTypeOf(row.id, row.mediaType),
        }));
    },

    listFailures(workItemId) {
      return db
        .select({
          reason: workItemImageFailures.reason,
          count: workItemImageFailures.count,
        })
        .from(workItemImageFailures)
        .where(eq(workItemImageFailures.workItemId, workItemId))
        .orderBy(asc(workItemImageFailures.reason))
        .all()
        .map(({ reason, count }) => {
          if (!isImageFailureReason(reason)) {
            throw new Error(
              `The work item ${workItemId} has an unknown reason of an image failure`,
            );
          }
          return { reason, count };
        });
    },

    find(workItemId, imageId) {
      const row = db
        .select({
          mediaType: workItemImages.mediaType,
          sourceUrl: workItemImages.sourceUrl,
          data: workItemImages.data,
        })
        .from(workItemImages)
        .where(isImageOf(workItemId, imageId))
        .get();
      return row === undefined
        ? undefined
        : { ...row, mediaType: mediaTypeOf(imageId, row.mediaType) };
    },

    remove(workItemId, imageId) {
      return (
        db
          .delete(workItemImages)
          .where(isImageOf(workItemId, imageId))
          .returning({ id: workItemImages.id })
          .all().length > 0
      );
    },
  };
}
