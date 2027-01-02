import { and, eq, isNull } from "drizzle-orm";

import { products, workItems } from "@/server/infrastructure/db/schema";

/**
 * タスクに、生きているプロダクトだけを結ぶ条件。消したプロダクトは結ばれず、結んだ列が NULL になる。
 *
 * 効いているプロダクト(`effectiveProductId`)は、この条件で結んだ `products.id` からだけ作る。
 */
export const ALIVE_PRODUCT = and(
  eq(products.id, workItems.productId),
  isNull(products.deletedAt),
);
