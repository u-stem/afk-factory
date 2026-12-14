import type { Clock } from "@/server/application/ports/clock";
import type { ProductRepository } from "@/server/application/ports/product-repository";
import { purgeThreshold } from "@/server/domain/retention";

export type PurgeDeletedProducts = () => number;

/**
 * 削除から 30 日を過ぎたプロダクトを、属する作業項目を未定にしてから、そのリポジトリと一緒に完全に消すユースケースを作る。
 *
 * @param deps 保存先と、時刻の ports。
 * @returns 消したプロダクトの数を返す関数。
 */
export function createPurgeDeletedProducts(deps: {
  readonly repository: ProductRepository;
  readonly clock: Clock;
}): PurgeDeletedProducts {
  // 完全に消すのは、ファクトリー自身である。
  return () =>
    deps.repository.purgeDeletedBefore(
      purgeThreshold(deps.clock.now()),
      "factory",
    );
}
