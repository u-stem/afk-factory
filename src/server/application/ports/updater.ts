import type { UpdateObservation } from "@/server/domain/update-status";

/**
 * 新しい版があるかを確かめる口。
 *
 * 確かめる方法は、実装が決める。ユースケースは、結果だけを知る。
 */
export type Updater = {
  /**
   * 新しい版を、1回確かめる。
   *
   * @returns 確かめた結果。ネットワークの失敗、gh のログインの失敗、時間切れなど、確かめられなかったときは undefined。
   */
  readonly check: () => Promise<UpdateObservation | undefined>;
};
