import { ghLoginEnv } from "@/server/infrastructure/gh/gh-env";
import { childEnv } from "@/server/infrastructure/process/child-env";

// サービスの定義が運ぶ、場所を指す変数のうち、`ghLoginEnv` に含まれないもの。
// `afkctl` が動かす mise は、これでデータの置き場を探す。運ばないと、置き場を変えた利用者は、いつまでも確かめられない。
// 定義が運ぶ変数は `src/cli/service/definition.ts` にあり、食い違いは `release-watch-env.small.test.ts` が見つける。
const SERVICE_LOCATION_VARIABLES = ["XDG_DATA_HOME"] as const;

/**
 * 新しい版の見張りが動かす `afkctl` の、環境変数を作る。
 *
 * サーバーの環境から、サービスの定義が運ぶ変数と、gh のログインに要る変数だけを渡す。
 * 運ぶ変数は、`childEnv` が写すもの(`PATH`、`HOME` など)と、場所を指す変数(`XDG_DATA_HOME`、`XDG_CONFIG_HOME`、`GH_CONFIG_DIR`)である。
 * ほかの変数(`DATABASE_PATH` など)は、渡さない。
 *
 * @param env サーバーの環境(`process.env`)。
 */
export function releaseWatchEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const locations: Record<string, string> = {};
  for (const name of SERVICE_LOCATION_VARIABLES) {
    const value = env[name];
    if (value !== undefined) locations[name] = value;
  }
  return childEnv(env, { ...ghLoginEnv(env), ...locations });
}
