import type { RunSandboxRecords } from "@/server/application/ports/run-sandbox-records";
import type { RepositoryConfigs } from "@/server/application/repository-configs";
import { needsDocker } from "@/server/domain/config-rules";

/**
 * 実行が、VM を使うかを答える。
 *
 * @param repository 実行のリポジトリ(`owner/name`)。
 * @param ownerId 作業のフォルダを持つ実行の ID。まだ始めていない実行は null。
 */
export type DockerUse = (repository: string, ownerId: string | null) => boolean;

/**
 * 実行が VM を使うかを、手元の記憶だけから答える関数を作る。
 *
 * VM の控えがあれば、使う。控えがなければ、リポジトリの設定を最後に読んだ結果で決める。
 * 控えだけでは、準備の途中でまだ VM を作っていない実行を見落とす。
 * 設定だけでは、サーバーを起こし直した直後(まだ読んでいない)と、動いている間に設定から外れた実行を見落とす。
 * レビューは、コードを動かすかを着手の後に決めるので、動かさないものも、使うと答える。
 *
 * @param deps 設定のファイルの確かめの記憶と、VM の控え。
 */
export function createDockerUse(deps: {
  readonly configs: Pick<RepositoryConfigs, "last">;
  readonly records: Pick<RunSandboxRecords, "list">;
}): DockerUse {
  return (repository, ownerId) => {
    if (ownerId !== null && deps.records.list().includes(ownerId)) return true;
    const read = deps.configs.last(repository)?.read;
    return read?.kind === "present" && needsDocker(read.config);
  };
}
