/** `checkStartIsolation` の結果。 */
type StartIsolation =
  { readonly ok: true } | { readonly ok: false; readonly message: string };

function isSet(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): boolean {
  const value = env[name];
  return value !== undefined && value !== "";
}

/**
 * 本番モードの起動が、DB とデータのフォルダの片方だけを動かしていないかを確かめる。
 *
 * 片方だけを動かすと、隔離したつもりの試験用のサーバーが、もう片方で本物に触れる。
 * - `AFK_FACTORY_DATA_DIR` だけ: DB は、本物の `<置き場>/afk-factory.db` になる
 * - `DATABASE_PATH` だけ: `repos/`、`runs/`、`scratch/` は、本物の `<置き場>` の下になる
 *
 * 開発モードは、DB が各 checkout の `data/` にあり、複製と実行も開発用の置き場に分かれるので、確かめない。
 * 空文字の値は、`resolveDatabasePath` と `resolveFactoryDirs` と同じく、ないものとみなす。
 * 起動を断る側の関数なので、DB にもフォルダにも触れない。DB の道具(`bun run db:reset` など)は、これを通らない。
 *
 * @param env 環境変数。`NODE_ENV`、`DATABASE_PATH`、`AFK_FACTORY_DATA_DIR` を読む。
 * @returns 起動してよいなら `{ ok: true }`。断るなら、設定すべき変数を示す英語のメッセージ。
 */
export function checkStartIsolation(
  env: Readonly<Record<string, string | undefined>>,
): StartIsolation {
  if (env["NODE_ENV"] !== "production") return { ok: true };
  const database = isSet(env, "DATABASE_PATH");
  const dataDir = isSet(env, "AFK_FACTORY_DATA_DIR");
  if (database === dataDir) return { ok: true };
  if (dataDir) {
    return {
      ok: false,
      message: [
        "Refusing to start in production mode: AFK_FACTORY_DATA_DIR is set but DATABASE_PATH is not.",
        "The database would be the real one in the data home, while repos/, runs/ and scratch/ would be in AFK_FACTORY_DATA_DIR.",
        "Set DATABASE_PATH too (both inside the same temporary folder), or unset AFK_FACTORY_DATA_DIR.",
      ].join("\n"),
    };
  }
  return {
    ok: false,
    message: [
      "Refusing to start in production mode: DATABASE_PATH is set but AFK_FACTORY_DATA_DIR is not.",
      "repos/, runs/ and scratch/ would be the real ones in the data home, while the database would be DATABASE_PATH.",
      "Set AFK_FACTORY_DATA_DIR too (both inside the same temporary folder), or unset DATABASE_PATH.",
    ].join("\n"),
  };
}
