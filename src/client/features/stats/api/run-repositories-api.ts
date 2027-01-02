import { createApiClient } from "@/client/lib/api-client";
import { RequestFailure, sendRequest } from "@/client/lib/request-failure";
import type { AppType } from "@/server/presentation/api";
import type { RunRepositories } from "@/shared/api-types";

// 同じオリジンの API を呼ぶ。`/api/run-repositories` のような、オリジンからのパスになる。
const runRepositories = createApiClient<AppType>().api["run-repositories"];

/**
 * 実行の記録にあるリポジトリを読む。登録を外したリポジトリも、過去の数字を見られるように、選択肢に出すためである。
 *
 * @returns リポジトリの `owner/name`。重複はなく、名前の順に並ぶ。
 * @throws 通信に失敗したときと、200 以外の応答のとき(`RequestFailure`)。
 */
export async function fetchRunRepositories(): Promise<RunRepositories> {
  const response = await sendRequest(() => runRepositories.$get());
  // RPC の型には 200 しかないが、500 も届きうる。型で絞り込まれないよう、数値として比べる。
  const status: number = response.status;
  if (status !== 200) {
    throw new RequestFailure(`Failed to load the run repositories: ${status}`);
  }
  return (await response.json()).repositories;
}
