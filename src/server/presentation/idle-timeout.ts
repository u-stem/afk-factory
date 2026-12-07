// gh を何度も待つ要求。
// 登録の候補の一覧は、gh で数百件を読むと 10 秒を超えることがある。
// 登録と「元に戻す」は、GitHub に確かめ直した後に、CI の設定を続けて読む(1回ごとに GH_TIMEOUT_MS まで待つ)。
// CI の「確かめ直す」も、CI の設定を続けて読む。受け入れは gh を呼ばないので、外さない。
// リポジトリの「確かめ直す」は、GitHub に確かめ直した後に、設定のファイルを取り込み直す。
const LONG_REQUESTS: readonly {
  readonly methods: readonly string[];
  readonly pathname: RegExp;
}[] = [
  // Hono は HEAD を GET のハンドラーに渡すので、HEAD も同じに扱う。
  { methods: ["GET", "HEAD"], pathname: /^\/api\/github\/repositories$/ },
  { methods: ["POST"], pathname: /^\/api\/products\/[^/]+\/repositories$/ },
  {
    methods: ["POST"],
    pathname: /^\/api\/products\/[^/]+\/repositories\/restore$/,
  },
  {
    methods: ["POST"],
    pathname: /^\/api\/products\/[^/]+\/repositories\/[^/]+\/ci-check$/,
  },
  {
    methods: ["POST"],
    pathname: /^\/api\/products\/[^/]+\/repositories\/[^/]+\/repository-check$/,
  },
];

/**
 * Bun.serve の idleTimeout を外す要求かを答える。
 *
 * idleTimeout は処理中の要求にもかかり、超えると、失敗の種類ではなく接続の切断が返る。
 * gh を何度も待つ要求だけ外し、待つ長さは、gh を止める各時間切れに任せる。
 *
 * @param method 要求のメソッド。大文字。
 * @param pathname 要求のパス。クエリは含めない。
 * @returns idleTimeout を外すなら true。
 */
export function needsNoIdleTimeout(method: string, pathname: string): boolean {
  return LONG_REQUESTS.some(
    (long) => long.methods.includes(method) && long.pathname.test(pathname),
  );
}
