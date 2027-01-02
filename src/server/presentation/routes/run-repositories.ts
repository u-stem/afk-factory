import { Hono } from "hono";

import type { ApiUseCases } from "@/server/presentation/api-use-cases";

/**
 * 実行の記録にあるリポジトリのルート。統計の絞り込みの選択肢で、画面だけが読む。
 *
 * @param useCases 各ルートが呼ぶユースケース。
 * @returns `/api` を除いた全体のパスでルートを持つ Hono のアプリ。`createApi` が束ねる。
 */
export function runRepositoryRoutes(useCases: ApiUseCases) {
  return new Hono().get("/run-repositories", (c) =>
    c.json({ repositories: useCases.getRunRepositories() }, 200),
  );
}
