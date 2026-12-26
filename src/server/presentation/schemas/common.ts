import { z } from "zod";

import { entityId } from "@/server/presentation/entity-id";
import {
  LIST_DEFAULT_LIMIT,
  LIST_MAX_LIMIT,
} from "@/server/presentation/request-limits";

export const idPath = z.object({ id: entityId });

export const imagePath = z.object({ id: entityId, imageId: entityId });

export const runPath = z.object({ id: entityId, runId: entityId });

// 中身を使わない POST の本文。元に戻す、やり直す、一時停止、再開などで共有する。
// requestGuard が POST に JSON の Content-Type を求めるので、空のオブジェクトを受け取る。
export const emptyBody = z.object({});

// 一覧の件数。省くと既定の件数で、上限を置き、一度に読む行の数を抑える。
export const pageLimit = z.coerce
  .number()
  .int()
  .positive()
  .max(LIST_MAX_LIMIT)
  .default(LIST_DEFAULT_LIMIT);
