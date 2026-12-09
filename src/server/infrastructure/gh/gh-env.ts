// 利用者の環境に上書きして、gh に渡す値。
// GH_HOST は、利用者の GH_HOST が GitHub Enterprise を指していても、github.com で解決するため。
// GH_PROMPT_DISABLED は、サーバーの中で対話を待たせないため。
// LC_ALL は、見分けに使う標準エラーの文言を、訳させないため。
// NO_COLOR と CLICOLOR_FORCE は、利用者が色を強いていても、`--json` の出力に色を付けさせないため。
// gh 2.106.0 は CLICOLOR_FORCE=1 のとき、パイプでも JSON に色を付け、NO_COLOR だけでは止まらない。
// GH_TELEMETRY は、ファクトリーが裏で呼ぶ gh から、利用の情報を送らせないため。DO_NOT_TRACK より優先される。
export const GH_PINNED_ENV = {
  GH_HOST: "github.com",
  GH_PROMPT_DISABLED: "1",
  LC_ALL: "C",
  NO_COLOR: "1",
  CLICOLOR_FORCE: "0",
  GH_TELEMETRY: "false",
};

// gh が認証に読む変数。
const GH_LOGIN_VARIABLES = [
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "GH_CONFIG_DIR",
  "XDG_CONFIG_HOME",
  "GH_HOST",
];

/**
 * サーバーの環境から、gh のログインに要る変数だけを取り出す。
 *
 * `childEnv` はエージェントにも使う厳しい許可の一覧なので、これらはそちらには足さない。
 * gh を動かす子と、`gh auth git-credential` を動かす git の子にだけ、呼ぶ側が `extra` として足す。
 * ファクトリーの gh と git が、利用者の同じログインで認証するため。
 *
 * @param env サーバーの環境(`process.env`)。
 * @returns 値のあるログインの変数。
 */
export function ghLoginEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const login: Record<string, string> = {};
  for (const name of GH_LOGIN_VARIABLES) {
    const value = env[name];
    if (value !== undefined) login[name] = value;
  }
  return login;
}

// 利用者の環境から、問い合わせの gh に渡さずに外す値。
// GH_FORCE_TTY は、パイプでも端末として振る舞わせ、JSON に色を付けさせ、ページャーなども動かす。
// gh 2.106.0 では、CLICOLOR_FORCE=0 を渡しても GH_FORCE_TTY の色は止まらない。
// GH_DEBUG と DEBUG(gh は古い名前として読む)は、gh に詳しい出力を標準エラーに出させる。`GH_DEBUG=api` は、HTTP の通信の中身も出す。
// 書き込みの本文と、標準エラーの文で結果を見分ける読み取りの両方で、通信の中身を出させず、見分けを乱させないため。
// GODEBUG は、Go の実行環境の診断である。`http2debug=2` は、HTTP/2 の通信を標準エラーに出す。
const OMITTED_QUERY_ENV: ReadonlySet<string> = new Set([
  "GH_FORCE_TTY",
  "GH_DEBUG",
  "DEBUG",
  "GODEBUG",
]);

/**
 * GitHub に問い合わせる gh に渡す環境変数を作る。
 *
 * サーバーの環境をそのまま渡し、`GH_FORCE_TTY` と、詳しい出力の変数(`GH_DEBUG`、`DEBUG`、`GODEBUG`)を外して、`GH_PINNED_ENV` で上書きする。
 * Bun が .env から読み込んだ `GITHUB_TOKEN` や `GH_TOKEN` も渡す。認証を gh に任せるため。
 *
 * @param env サーバーの環境(`process.env`)。
 * @returns gh に渡す環境変数のすべて。
 */
export function ghQueryEnv(
  env: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const userEnv = Object.fromEntries(
    Object.entries(env).filter(
      (entry): entry is [string, string] =>
        !OMITTED_QUERY_ENV.has(entry[0]) && entry[1] !== undefined,
    ),
  );
  return { ...userEnv, ...GH_PINNED_ENV };
}
