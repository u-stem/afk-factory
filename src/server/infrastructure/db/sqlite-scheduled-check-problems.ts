import { and, eq, inArray, or } from "drizzle-orm";

import {
  isSameRepository,
  type StoredRepository,
} from "@/server/domain/repository-identity";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import {
  repositories,
  scheduledCheckProblems,
} from "@/server/infrastructure/db/schema";

// リポジトリの行が増えるか、消えるか、どのリポジトリかが分かったときの、点検が見つけた問題の扱い。
// 外部キーが、問題の残るリポジトリとプロダクトの削除を止めるので、どれも、行を書くのと同じトランザクションで呼ぶ。

type Writer = Pick<AppDatabase, "select" | "update" | "delete">;

/**
 * リポジトリを外す前に、その行の問題を行から外し、リポジトリを見分ける値を残す。
 *
 * 登録し直したときと、残した行が同じリポジトリだと分かったときに、終わっていないタスクと見送った問題を思い出せるようにするため(`adoptProblemsOfRepository` と `adoptProblemsOfCheckedRepository`)。
 *
 * @param tx トランザクション。
 * @param repository 外すリポジトリの行。
 */
export function detachProblemsOfRepository(
  tx: Writer,
  repository: StoredRepository,
): void {
  tx.update(scheduledCheckProblems)
    .set({
      repositoryId: null,
      formerProductId: repository.productId,
      formerGithubId: repository.githubId,
      formerFullName: repository.fullName,
    })
    .where(eq(scheduledCheckProblems.repositoryId, repository.id))
    .run();
}

/**
 * リポジトリを登録した後に、同じプロダクトから前に外した、同じリポジトリの問題を、新しい行に結び直す。
 *
 * @param tx トランザクション。
 * @param repository 登録したリポジトリの行。
 */
export function adoptProblemsOfRepository(
  tx: Writer,
  repository: StoredRepository,
): void {
  const ids = tx
    .select({
      id: scheduledCheckProblems.id,
      githubId: scheduledCheckProblems.formerGithubId,
      fullName: scheduledCheckProblems.formerFullName,
    })
    .from(scheduledCheckProblems)
    .where(eq(scheduledCheckProblems.formerProductId, repository.productId))
    .all()
    .filter(
      ({ githubId, fullName }) =>
        fullName !== null &&
        isSameRepository({ githubId, fullName }, repository),
    )
    .map(({ id }) => id);
  tx.update(scheduledCheckProblems)
    .set({
      repositoryId: repository.id,
      formerProductId: null,
      formerGithubId: null,
      formerFullName: null,
    })
    .where(inArray(scheduledCheckProblems.id, ids))
    .run();
}

/**
 * リポジトリを GitHub で確かめた後に、同じプロダクトから前に外した、同じ GitHub の ID の問題を、その行に結び直す。
 *
 * 登録のときと違い、名前では見分けない。確かめは改名に追って名前を書き換えるので、ID のない行を外した後に、別のリポジトリが同じ名前になりうるため。
 *
 * @param tx トランザクション。
 * @param repository 確かめたリポジトリの行と、GitHub が答えた ID。
 */
export function adoptProblemsOfCheckedRepository(
  tx: Writer,
  repository: {
    readonly id: string;
    readonly productId: string;
    readonly githubId: string;
  },
): void {
  tx.update(scheduledCheckProblems)
    .set({
      repositoryId: repository.id,
      formerProductId: null,
      formerGithubId: null,
      formerFullName: null,
    })
    .where(
      and(
        eq(scheduledCheckProblems.formerProductId, repository.productId),
        eq(scheduledCheckProblems.formerGithubId, repository.githubId),
      ),
    )
    .run();
}

/**
 * 同じリポジトリの2つの行を1つにまとめる前に、消す行の問題を、残す行へ移す。
 *
 * @param tx トランザクション。
 * @param from 消すリポジトリの行の ID。
 * @param to 残すリポジトリの行の ID。
 */
export function moveProblemsToRepository(
  tx: Writer,
  from: string,
  to: string,
): void {
  tx.update(scheduledCheckProblems)
    .set({ repositoryId: to })
    .where(eq(scheduledCheckProblems.repositoryId, from))
    .run();
}

/**
 * プロダクトを完全に消す前に、その問題をすべて消す。前に外したリポジトリの問題も消す。
 *
 * @param tx トランザクション。
 * @param productIds 消すプロダクトの ID。
 */
export function removeProblemsOfProducts(
  tx: Writer,
  productIds: readonly string[],
): void {
  const ofProducts = tx
    .select({ id: repositories.id })
    .from(repositories)
    .where(inArray(repositories.productId, [...productIds]));
  tx.delete(scheduledCheckProblems)
    .where(
      or(
        inArray(scheduledCheckProblems.repositoryId, ofProducts),
        inArray(scheduledCheckProblems.formerProductId, [...productIds]),
      ),
    )
    .run();
}
