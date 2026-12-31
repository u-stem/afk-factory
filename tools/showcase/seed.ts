import {
  BLOG_EXTENSION,
  FIRST_EXTENSION,
  STORE_ORIGINS,
} from "@tools/fakes/origins";
import { CAUTION_TITLES } from "@tools/showcase/caution-fixtures";
import {
  DESIGN_FIRST_TITLE,
  DESIGN_GATE_TITLE,
  DESIGN_REDONE_TITLE,
  MOCKUP_REVISED_TITLES,
  REQUIREMENTS_GATE_TITLE,
} from "@tools/showcase/gate-document-fixtures";
import { STOP_ITEMS } from "@tools/showcase/stop-fixtures";

import type { AddWorkItemBody } from "@/client/features/work-items/api/work-items-api";
import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";

/** 「ストア」のプロダクトの名前。 */
const STORE_PRODUCT = "ストア";

// 「ブログ」と「ストア」が、同じラベルで分け合うリポジトリ。
const SHARED_BLOG_REPOSITORY = "acme/blog-api";

/**
 * 見本のタスク。
 *
 * `product` は、付ける見本のプロダクトの名前(`SEED_PRODUCTS` の `name`)。省くと未定にする。
 * `repository` は、選ぶリポジトリの `owner/name`。省くと選ばない(null)にする。
 */
export type SeedWorkItem = Omit<AddWorkItemBody, "productId" | "repository"> & {
  readonly product?: string;
  readonly repository?: string;
};

/**
 * 見本のタスクの素の行。
 *
 * 長いタイトルの折り返し、Markdown の説明(見出し、チェックリスト、表、コード、色分けした囲みコード、リンク)、説明のないタスクを含む。
 * 最初と最後のタスクに「ブログ」を付け、間のタスクは未定にする。
 * 行のプロダクト名と詳細の属性が出て、プロダクトのページで全体の順位が飛ぶ(1、3)ようにするため。
 * 最初のタスクでは、「ブログ」の2つのリポジトリから1つを選ぶ。詳細の画面に、リポジトリの属性が出るようにするため。
 * 「afktory」には付けない。そのプロダクトのページで、タスクが0件の表示を見せるため。
 */
export const SEED_WORK_ITEMS: readonly SeedWorkItem[] = [
  {
    title:
      "パスワードを忘れたときに、メールで届くリンクから新しいパスワードを決められるようにする",
    kind: "feature",
    product: "ブログ",
    repository: "acme/blog-web",
    description: [
      "ログイン画面に「パスワードを忘れた」のリンクを置く。",
      "届いたリンクは30分で無効にする。",
      "",
      "メールの送信には、既存の通知の仕組み(`notify()`)を使う。",
      "",
      "```ts",
      "// 再設定のリンクは、30分で切れる",
      "const link = await issueResetLink(user.id);",
      "```",
      "",
      "```diff",
      "-const TTL_MINUTES = 60;",
      "+const TTL_MINUTES = 30;",
      "```",
      "",
      "## 完了の条件",
      "",
      "- [ ] ログイン画面から、再設定のメールを送れる",
      "- [ ] メールのリンクから、新しいパスワードを決められる",
      "- [ ] 30分を過ぎたリンクでは、再設定できないことを伝える",
      "  - [ ] 期限切れの文言を決める",
      "",
      "## 確認すること",
      "",
      "- [ ] 登録していないメールアドレスでも、同じ画面を出す",
      "",
      "- [x] 再設定のメールが届くまでの時間を、画面に書く。長い文のときに折り返しても、本文の左がそろうこと",
      "",
      "参考: https://example.com/docs/password-reset",
    ].join("\n"),
  },
  {
    title: "一覧の登録日が、日付の変わり目で前の日になる",
    kind: "bug",
    description: [
      "日本時間の0時から9時に登録したタスクで起きる。",
      "",
      "1. 0時から9時の間にタスクを登録する",
      "2. 一覧の登録日を見る",
      "",
      "| 登録した時刻 | 一覧の日付 |",
      "| ------------ | ---------- |",
      "| 12/2 0:30    | 12/1       |",
      "| 12/2 10:00   | 12/2       |",
    ].join("\n"),
  },
  {
    title: "依存パッケージを最新に揃える",
    kind: "chore",
    product: "ブログ",
    description: "",
  },
];

/**
 * 見本のプロダクト。作った順にサイドバーへ並ぶ。
 *
 * 最初のプロダクトは、リポジトリもタスクもない。
 * 最初のプロダクトの拡張リポジトリは、中身が正しくない(`FIRST_EXTENSION_ORIGIN`)。設定の画面に、その理由の帯が出る。
 * 2つ目の「ブログ」は、3つのリポジトリとタスクと、拡張リポジトリを持つ。
 * 3つ目の「ストア」は、一時フォルダの origin(`origins.ts`)を持つ。拡張リポジトリは結ばない。設定の画面に、結んでいない状態が出る。
 * 最初のプロダクトは、Issue のラベルの接頭辞を決めている。設定の画面に、決めた状態が出る。
 * 「ブログ」と「ストア」は、blog-api を同じラベルで分け合う。「Issue と PR のラベル」の節に、知らせが出る。
 * 最初のプロダクトは、実行の時間の上限だけを上書きする。「1回の実行の上限」の行に、上書きする欄と、全体に従う欄が並ぶ。
 */
export const SEED_PRODUCTS: readonly {
  readonly name: string;
  readonly repositories: readonly string[];
  /** 結ぶ拡張リポジトリの `owner/name`。省くと結ばない。 */
  readonly extension?: string;
  /** 決める Issue のラベルの接頭辞。省くと決めず、ファクトリー全体の接頭辞に合わせる。 */
  readonly issueLabelPrefix?: string;
  /** 上書きする、1回の実行の時間の上限(分)。省くと、全体に従う。 */
  readonly timeLimitMinutes?: number;
}[] = [
  {
    name: "afktory",
    repositories: [],
    extension: FIRST_EXTENSION,
    issueLabelPrefix: "factory",
    timeLimitMinutes: 120,
  },
  {
    name: "ブログ",
    repositories: ["acme/blog-web", "acme/blog-api", "acme/blog-worker"],
    extension: BLOG_EXTENSION,
  },
  {
    name: STORE_PRODUCT,
    // 「ブログ」の blog-api も登録する。2つのプロダクトが同じリポジトリを、同じラベルで分け合う状態を、設定の画面の「Issue と PR のラベル」の節に写すため。
    // タスクは付けず、実行も流さない。ほかの画面に写るのは、追加のダイアログのリポジトリの選択肢だけである。
    repositories: [
      ...STORE_ORIGINS.map((origin) => origin.fullName),
      SHARED_BLOG_REPOSITORY,
    ],
  },
];

/**
 * MCP の入口(`add_work_item`)から、保留で足す見本のタスク。
 *
 * 入口の名前は、詳細の画面には出ない。`afktory show` の「追加元」の行で見せる。
 * プロダクトは付けない。プロダクトのページの件数と順位に、手を触れないため。
 */
export const MCP_WORK_ITEM = {
  title: "Claude のセッションから積んだ、依存パッケージの更新の確認",
  kind: "chore",
  description: "更新できるパッケージを調べて、一覧にまとめる。",
} as const;

/**
 * ラベルを付けた Issue の見本。見本の行は、Issue の記録と一緒に足す(`issues.ts`)。
 *
 * - `decided`: 「ブログ」だけが登録した blog-web の Issue。プロダクトとリポジトリが決まったタスクになる
 * - `undecided`: 「ブログ」と「ストア」が、同じラベルで分け合う blog-api の Issue。プロダクトを未定にしたタスクになる
 * - `closed`: 「ブログ」だけが登録した blog-worker の Issue。足した後に閉じ、着手する前に、ファクトリーが中止にしたタスクになる
 *
 * ラベルを付けた時刻は、見本を作るより前の固定の時刻にする。
 */
export const ISSUE_WORK_ITEMS = {
  decided: {
    repository: "acme/blog-web",
    issue: {
      id: "I_blog_web_14",
      number: 14,
      title: "記事の一覧に、タグで絞り込む欄を足す",
      body: [
        "記事の数が増えて、目的の記事を探しにくい。",
        "",
        "- タグを選ぶと、そのタグの記事だけが並ぶ",
        "- 選んだタグは、URL に残す",
      ].join("\n"),
      labeledAt: "2026-12-01T09:00:00.000Z",
    },
  },
  undecided: {
    repository: SHARED_BLOG_REPOSITORY,
    issue: {
      id: "I_blog_api_8",
      number: 8,
      title: "記事の API が、削除した記事を返す",
      body: "削除した記事が、一覧の API に残る。削除の印を見て、除く。",
      labeledAt: "2026-12-01T09:30:00.000Z",
    },
  },
  closed: {
    repository: "acme/blog-worker",
    issue: {
      id: "I_blog_worker_3",
      number: 3,
      title: "ワーカーの再試行の間隔を、設定で変えられるようにする",
      body: "再試行の間隔が固定で、混んでいるときに待たされる。設定の値で変える。",
      labeledAt: "2026-12-01T09:45:00.000Z",
    },
  },
} as const;

/**
 * 足した後に起きた、`ISSUE_WORK_ITEMS.decided` の Issue のコメントの見本。
 *
 * - `other`: ほかの人のコメント。知らせに数える
 * - `viewer`: ログインしているユーザー自身が書いた、ふつうのコメント。知らせに数える
 * - `factory`: ファクトリーが足したことを知らせたコメント(1行目が見えない印)。知らせに数えない
 *
 * 知らせは「本文が編集され、新しいコメントが2件あります」になる。
 * 画面には、コメントの文が出ない。
 */
export const ISSUE_CHANGES = {
  comments: [
    {
      id: "IC_blog_web_14_notice",
      author: "viewer",
      body: `${FACTORY_POST_MARKER}\nafktory がこの Issue をタスクとして追加しました。`,
    },
    {
      id: "IC_blog_web_14_other",
      author: "other",
      body: "タグは、複数選べるようにしたい。",
    },
    {
      id: "IC_blog_web_14_viewer",
      author: "viewer",
      body: "選んだタグの数は、URL の長さの上限に収める。",
    },
  ],
} as const;

/**
 * 変更は要らないと結論して止まる、GitHub の Issue の見本。題と説明は、`STOP_ITEMS` と同じである。
 *
 * - `unchanged`: store-api の Issue。手つかずで入力待ちになり、カードに「元の Issue も閉じる」が出る
 * - `done`: store-api の Issue。元の Issue も閉じて完了にした形で足す
 */
export const ISSUE_STOP_ITEMS = {
  unchanged: {
    repository: "acme/store-api",
    issue: {
      id: "I_store_api_21",
      number: 21,
      title: STOP_ITEMS.issueUnchangedStop.title,
      body: STOP_ITEMS.issueUnchangedStop.description,
      labeledAt: "2026-12-01T10:00:00.000Z",
    },
  },
  done: {
    repository: "acme/store-api",
    issue: {
      id: "I_store_api_22",
      number: 22,
      title: STOP_ITEMS.issueNoChangeDone.title,
      body: STOP_ITEMS.issueNoChangeDone.description,
      labeledAt: "2026-12-01T10:15:00.000Z",
    },
  },
} as const;

/**
 * 実装の前に書かせる流れを、誰が選んだかを見せる、GitHub の Issue の見本。5件とも store-api の Issue で、保留で足して、着手させない。
 *
 * - `chosen`: ファクトリーが、要件から始める流れを、80字ほどの理由つきで選んだタスク。詳細の「実装の前に」の行の下に、理由が出る
 * - `noReason`: ファクトリーが、要件から始める流れを、理由なしで選んだタスク。「ファクトリーが選びました」だけが出る
 * - `unjudged`: 誰も選んでいないタスク。編集のダイアログの「ファクトリーに任せる」が、入った形で出る
 * - `human`: 人が、設計から始める流れを選んだタスク。編集のダイアログの「ファクトリーに任せる」が、切れた形で出る
 * - `judgedNothing`: ファクトリーが判断を試みて、何も選べなかったタスク。判断し直されないので、「ファクトリーに任せる」は切れた形で出る
 */
export const ISSUE_FLOW_ITEMS = {
  chosen: {
    repository: "acme/store-api",
    issue: {
      id: "I_store_api_31",
      number: 31,
      title: "注文の履歴を、期間で絞って返せるようにする",
      body: "注文の履歴の API が、全件を返している。期間を指定して絞れるようにしたい。",
      labeledAt: "2026-12-01T11:00:00.000Z",
    },
    choice: {
      pattern: "requirements_first",
      reason:
        "完了の条件が書かれておらず、期間の指定と並び順の扱いも決まっていない。先に要件を決めて、受け入れ条件を人が確かめてから実装に進めるほうが、手戻りが少ないと判断した。",
    },
  },
  noReason: {
    repository: "acme/store-api",
    issue: {
      id: "I_store_api_32",
      number: 32,
      title: "在庫の数を返す API が、ときどき古い値を返す",
      body: "在庫を更新した直後に API を呼ぶと、更新前の数が返ることがある。",
      labeledAt: "2026-12-01T11:15:00.000Z",
    },
    choice: { pattern: "requirements_first", reason: null },
  },
  unjudged: {
    repository: "acme/store-api",
    issue: {
      id: "I_store_api_33",
      number: 33,
      title: "配送先の住所の検証を、郵便番号の桁数も見るようにする",
      body: "郵便番号が7桁でなくても、注文を確定できてしまう。",
      labeledAt: "2026-12-01T11:30:00.000Z",
    },
  },
  human: {
    repository: "acme/store-api",
    issue: {
      id: "I_store_api_34",
      number: 34,
      title: "クーポンの有効期限を、その日の終わりまでにする",
      body: "有効期限の日の0時に、クーポンが使えなくなる。その日の終わりまで使えるようにする。",
      labeledAt: "2026-12-01T11:45:00.000Z",
    },
    pattern: "design_first",
  },
  judgedNothing: {
    repository: "acme/store-api",
    issue: {
      id: "I_store_api_35",
      number: 35,
      title: "返品の受け付けを、購入から30日までにする",
      body: "返品の期限が決まっていない。購入の日から30日までに限りたい。",
      labeledAt: "2026-12-01T12:00:00.000Z",
    },
  },
} as const;

/**
 * PR をマージした後も、元の Issue が開いたまま残ったタスクの見本。PR は、どれも store-web にある。
 *
 * - `open`: エージェントと人が外した部分が1つずつあるタスク。「閉じる」と「残す」を選べる
 * - `closing`: 「閉じる」を選んだ後の、閉じている途中のタスク
 * - `closeFailed`: 「閉じる」を選んだが、閉じられなかったタスク
 * - `otherRepository`: Issue が、PR と違うリポジトリ(store-api)にあるタスク。「閉じる」を選べない
 * - `unknownOmissions`: 入れなかった部分の一覧を読めなかったタスク
 *
 * `closing` のほかは、偽の gh の置き場にも書く(`leftover-github.ts`)。
 */
export const LEFTOVER_ISSUE_ITEMS = {
  open: {
    repository: "acme/store-web",
    issue: {
      id: "I_store_web_41",
      number: 41,
      title: "注文の一覧を、期間と店舗で絞り込めるようにする",
      body: "注文が増えて探しにくい。期間と店舗で絞り込み、選んだ条件は保存したい。",
      labeledAt: "2026-12-01T13:00:00.000Z",
    },
    pullRequest: 301,
  },
  closing: {
    repository: "acme/store-web",
    issue: {
      id: "I_store_web_42",
      number: 42,
      title: "商品の画像を、拡大して見られるようにする",
      body: "商品の画像が小さい。押したら拡大してほしい。",
      labeledAt: "2026-12-01T13:15:00.000Z",
    },
    pullRequest: 302,
  },
  closeFailed: {
    repository: "acme/store-web",
    issue: {
      id: "I_store_web_43",
      number: 43,
      title: "カートの合計に、送料を含めて出す",
      body: "送料が最後の画面まで分からない。カートで合計に含めて見せたい。",
      labeledAt: "2026-12-01T13:30:00.000Z",
    },
    pullRequest: 303,
  },
  otherRepository: {
    repository: "acme/store-api",
    issue: {
      id: "I_store_api_44",
      number: 44,
      title: "配送の状況を、注文の詳細に出す",
      body: "API は配送の状況を返している。画面の注文の詳細にも出したい。",
      labeledAt: "2026-12-01T13:45:00.000Z",
    },
    pullRequest: 304,
  },
  unknownOmissions: {
    repository: "acme/store-web",
    issue: {
      id: "I_store_web_45",
      number: 45,
      title: "お気に入りの商品を、並べ替えられるようにする",
      body: "お気に入りが増えると探しにくい。追加した順と値段の順で並べ替えたい。",
      labeledAt: "2026-12-01T14:00:00.000Z",
    },
    pullRequest: 305,
  },
} as const;

/**
 * 「ストア」の見本のタスクのうち、見本の行(`implementation.ts`、`gates.ts`、`revisions.ts`)が、題と説明を共有するもの。
 *
 * - `review`、`merged`、`defect`: store-web のタスク。どちらも、注意が必要な変更を含む(`caution-fixtures.ts`)。`defect` は、`merged` を原因のタスクとして結ぶ
 * - `paused`、`canceled`: store-admin のタスク。エージェントが動き出した後に、利用者が一時停止と中止にした形で足す
 * - `postMergeWaiting`、`postMergeFailed`: store-web のタスク。マージのコミットのチェックが、終わらないものと失敗したもの
 * - `setup`: store-site の初期設定
 * - `revised`、`failedRevision`: store-web のタスク。修正の依頼の答えを持つ(`REVISION_REQUESTS`)
 * - `prePrReviewed`、`prePrNotFixed`、`requirementsGate`、`designFirst`、`designGate`、`designRedone`、`mockupRevisedLimit`、`mockupRevisedFailed`: 実装の前に書かせる流れのタスクと、PR の前のレビューのタスク(`gate-document-fixtures.ts`、`pre-review-fixtures.ts`)
 */
export const STORE_WORK_ITEMS = {
  review: {
    title: CAUTION_TITLES.waiting,
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "在庫が5個以下のときは、数を強調して出す。",
  },
  merged: {
    title: CAUTION_TITLES.merged,
    kind: "bug",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "送料を足した額を、合計として出す。",
  },
  defect: {
    title: "送料が無料のはずの注文に、送料が足される",
    kind: "bug",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "合計が、送料を足す前の額になる不具合を直した後に見つかった。",
    hold: true,
  },
  setup: {
    title: "acme/store-site の初期設定",
    kind: "setup",
    product: STORE_PRODUCT,
    repository: "acme/store-site",
    description: [
      "## 目的",
      "",
      "store-site で、タスクを進められるようにする。",
      "",
      "## 変えないこと",
      "",
      "パッケージ管理は bun を使う。npm は使わない。",
    ].join("\n"),
  },
  postMergeWaiting: {
    title: "商品の詳細に、サイズの表を足す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "サイズごとの寸法を、表で見せる。",
  },
  postMergeFailed: {
    title: "カートの合計を、割引のあとの額で出す",
    kind: "bug",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "割引のクーポンを使うと、合計が割引の前の額になる。",
  },
  prePrReviewed: {
    title: "商品の一覧を、価格の順に並べ替えられるようにする",
    kind: "feature",
    pattern: "requirements_first",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description:
      "安い順と高い順を選べるようにする。選んだ順は、アドレスに残す。",
  },
  prePrNotFixed: {
    title: "注文の確認の画面に、配送先の電話番号を出す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "任意の欄なので、入力がないときは、「未入力」と書く。",
  },
  requirementsGate: {
    title: REQUIREMENTS_GATE_TITLE,
    kind: "feature",
    pattern: "requirements_first",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description:
      "確認メールを見れば、いつ届くかが分かるようにする。予定日は、注文を確定した時点のものでよい。",
  },
  designFirst: {
    title: DESIGN_FIRST_TITLE,
    kind: "feature",
    pattern: "design_first",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "期間を選んで、注文の履歴を CSV で書き出せるようにする。",
  },
  designGate: {
    title: DESIGN_GATE_TITLE,
    kind: "feature",
    pattern: "requirements_design_first",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "期間を決めて、注文の件数を数えて見られるようにする。",
  },
  designRedone: {
    title: DESIGN_REDONE_TITLE,
    kind: "feature",
    pattern: "design_first",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "注文の履歴を、お客さんの名前で絞り込めるようにする。",
  },
  mockupRevisedLimit: {
    title: MOCKUP_REVISED_TITLES.limit,
    kind: "feature",
    pattern: "design_first",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "お客さんの名前を打つと、その人の注文だけが並ぶようにする。",
  },
  mockupRevisedFailed: {
    title: MOCKUP_REVISED_TITLES.failed,
    kind: "feature",
    pattern: "design_first",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "名前の一部を打って、注文を絞り込めるようにする。",
  },
  paused: {
    title: "管理画面の売上のグラフに、前の年の線を足す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-admin",
    description: "前の年の線は、今の年の線より淡く出す。",
  },
  canceled: {
    title: "管理画面のログインに、二段階の認証を足す",
    kind: "chore",
    product: STORE_PRODUCT,
    repository: "acme/store-admin",
    description: "",
  },
  revised: {
    title: "注文の確認メールの件名に、注文番号を入れる",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "件名は「ご注文の確認 (注文番号 1234)」の形にする。",
  },
  failedRevision: {
    title: "商品ページの価格の表示を、税込にそろえる",
    kind: "bug",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "一覧は税込で、商品ページだけが税抜になっている。",
  },
} as const satisfies Record<string, SeedWorkItem>;

/**
 * 「ストア」のタスクに出す、修正の依頼の内容。
 *
 * - `revised`: 3回続けて出す依頼。そのつど直して、確認待ちに戻る
 * - `failedRevision`: ブランチの履歴が書き換わった後に出した依頼。失敗する
 * - `answered`: `merged` のタスクに出す質問。末尾が「?」なので、コミットせずに「回答」で答えた形になる
 * - `declined`: `closed` のタスクに出す頼み。「書き直」を含むので、コミットせずに「見送り」で答えた形になる
 */
export const REVISION_REQUESTS = {
  revised: [
    "件名の注文番号は、数字の前に「#」を付けて出してください。",
    "件名が長くなるときは、商品名を省いてください。",
    "件名の英語版も、同じ形にそろえてください。",
  ],
  failedRevision: "価格の下に、税込であることを小さく書いてください。",
  answered: "合計に送料を足す処理は、どの関数で行っていますか?",
  declined:
    "画像の読み込みの仕組みを、すべて別のライブラリに書き直してください。",
} as const;
