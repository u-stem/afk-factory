import { join, resolve } from "node:path";

/**
 * 計測するプロジェクトのルート。
 *
 * 既定はこのリポジトリである。
 * `COVERAGE_ROOT` で別のフォルダに替えられる。run.ts のテストが、小さな試しのプロジェクトを流すために使う。
 */
export const ROOT = resolve(
  process.env.COVERAGE_ROOT ?? join(import.meta.dir, "../.."),
);
