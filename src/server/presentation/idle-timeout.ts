import { entityId } from "@/server/presentation/entity-id";

// gh かエージェントを何度も待つ要求。
// 登録の候補の一覧は、gh で数百件を読むと10秒を超えることがある。
// リポジトリの「再確認」は、GitHub に確かめ直した後に、設定のファイルを取り込み直す。
// 拡張リポジトリの「再確認」も、gh と git を何度も待つ。
// 点検の読み直しと保存も、gh に確かめた後に、設定のファイルを取り込み直す。読み直しは、プロダクトのすべてのリポジトリを順に回る。
// 「PR を閉じてやり直す」は、gh で PR の状態を読んで閉じた後に、git で作業のフォルダを消す。
// 「もう一度レビューする」は、gh で PR の姿を読んだ後に、承認と自動マージを読む。
// 拡張リポジトリを新しく作る操作は、gh で作り、git でテンプレートを push し、gh で引いてから結ぶ。
// データのフォルダの大きさは、測り終えてから答える。ファイルが多いと、10秒を超える(上限は `WORKSPACE_USAGE_TIMEOUT_MS`)。
// Docker の様子と、タスクの VM の様子は、`sbx` を何度か待つ。答えない `sbx` では、1つごとの時間切れの合計が10秒を超える。
// 登録の前の確かめと、アシスタントへの質問も、エージェントを1回起こして長引く(`READINESS_LIMITS`、`ASSISTANT_LIMITS`)。ただし、ここには載せない。
// 検査を通っていない要求と、本文を読み終えていない要求まで外さないよう、API が、検査と本文の検証の後に外す(`createApi`)。
const LONG_REQUESTS: readonly {
  readonly methods: readonly string[];
  readonly pathname: RegExp;
  /** パスの1つ目の括弧の部分が、API の ID の形か。ID を含まない要求は、省く。 */
  readonly idAt?: true;
}[] = [
  // Hono は HEAD を GET のハンドラーに渡すので、HEAD も同じに扱う。
  { methods: ["GET", "HEAD"], pathname: /^\/api\/github\/repositories$/ },
  { methods: ["GET", "HEAD"], pathname: /^\/api\/data-location\/usage$/ },
  { methods: ["GET", "HEAD"], pathname: /^\/api\/docker$/ },
  {
    methods: ["GET", "HEAD"],
    pathname: /^\/api\/work-items\/([^/]+)\/sandbox$/,
    idAt: true,
  },
  {
    methods: ["POST"],
    pathname: /^\/api\/products\/[^/]+\/repositories\/[^/]+\/repository-check$/,
  },
  {
    methods: ["POST"],
    pathname: /^\/api\/products\/[^/]+\/extension\/repository$/,
  },
  {
    methods: ["POST"],
    pathname: /^\/api\/products\/[^/]+\/extension\/check$/,
  },
  {
    methods: ["POST"],
    pathname: /^\/api\/products\/[^/]+\/scheduled-checks\/refresh$/,
  },
  {
    methods: ["PUT"],
    pathname: /^\/api\/products\/[^/]+\/scheduled-checks$/,
  },
  {
    methods: ["POST"],
    // API が受けない形の ID には、時間の上限を外す理由がない。
    pathname: /^\/api\/work-items\/([^/]+)\/close-and-(?:retry|cancel)$/,
    idAt: true,
  },
  {
    methods: ["POST"],
    pathname: /^\/api\/work-items\/([^/]+)\/rereview$/,
    idAt: true,
  },
];

/**
 * Bun.serve の idleTimeout を外す要求かを答える。
 *
 * idleTimeout は処理中の要求にもかかり、超えると、失敗の種類ではなく接続の切断が返る。
 * gh を何度も待つ要求と、エージェントを待つ要求だけ外し、待つ長さは、それぞれを止める時間切れに任せる。
 *
 * @param method 要求のメソッド。大文字。
 * @param pathname 要求のパス。クエリは含めない。
 * @returns idleTimeout を外すなら true。
 */
export function needsNoIdleTimeout(method: string, pathname: string): boolean {
  return LONG_REQUESTS.some((long) => {
    if (!long.methods.includes(method)) return false;
    const found = long.pathname.exec(pathname);
    if (found === null) return false;
    return long.idAt === undefined || entityId.safeParse(found[1]).success;
  });
}
