import type { ContentScan, TestScan } from "@/server/domain/review-flags";

/** 中身を読んだファイルがない結果。 */
export const NO_TEST_SCAN: TestScan = { skipped: [], unread: [] };

/** 当たるファイルがない結果。 */
export const NO_CONTENT_SCAN: ContentScan = { hidden: [], unread: [] };
