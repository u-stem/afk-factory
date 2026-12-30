import type { DockerProblem } from "@/server/domain/start-blocker";

/** VM を使う作業の、準備ができているかを読む。 */
export interface DockerReadiness {
  /**
   * 今、足りないものを1つ読む。
   *
   * 読めなければ、道具を使えないので、`docker_not_ready` を返す。例外は投げない。
   * ログインの期限が切れていることは、分からない。
   *
   * @returns 足りないもの。足りていれば null。
   */
  read(): Promise<DockerProblem | null>;
}
