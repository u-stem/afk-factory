import type { AddWorkItemBody } from "@/client/features/work-items/api/work-items-api";
import { FACTORY_POST_MARKER } from "@/server/domain/github-comment";

import type { FakeCommentsFile } from "./fake-gh";
import {
  DESIGN_FIRST_TITLE,
  DESIGN_GATE_TITLE,
  DESIGN_REDONE_TITLE,
  REQUIREMENTS_GATE_TITLE,
} from "./gate-document-fixtures";
import {
  AUDIT_CLEAN_ITEM,
  AUDIT_RECORDED_ITEM,
  INVESTIGATION_ITEMS,
} from "./investigation-fixtures";
import { BLOG_EXTENSION, FIRST_EXTENSION, STORE_ORIGINS } from "./origins";
import { RISK_TITLES } from "./risk-fixtures";
import { STOP_ITEMS } from "./stop-fixtures";

/** 実行を流す見本のプロダクトの名前。 */
export const STORE_PRODUCT = "ストア";

// 「ブログ」と「ストア」が、同じラベルで分け合うリポジトリ。
const SHARED_BLOG_REPOSITORY = "acme/blog-api";

/**
 * 見本の作業項目。
 *
 * `product` は、付ける見本のプロダクトの名前(`SEED_PRODUCTS` の `name`)。省くと未定にする。
 * `repository` は、選ぶリポジトリの `owner/name`。省くと選ばない(null)にする。
 */
export type SeedWorkItem = Omit<AddWorkItemBody, "productId" | "repository"> & {
  readonly product?: string;
  readonly repository?: string;
};

/**
 * 撮る前に API から登録する見本の作業項目。最初の項目を、詳細の画面で撮る。
 *
 * 「ストア」の項目(`STORE_WORK_ITEMS`)を流し始めた後に足す。一覧で、それらより下に並ぶ。
 *
 * 長いタイトルの折り返し、Markdown の説明(見出し、チェックリスト、表、コード、色分けした囲みコード、リンク)、説明のない項目が画像に出るようにしている。
 * 最初と最後の項目に「ブログ」を付け、間の項目は未定にする。
 * 行のプロダクト名と詳細の属性が写り、プロダクトのページで全体の順位が飛ぶ(1、3)のが写るようにするため。
 * 最初の項目では、「ブログ」の2つのリポジトリから1つを選ぶ。詳細の画面に、リポジトリの属性が写るようにするため。
 * 「afk-factory」には付けない。そのプロダクトのページで、作業項目が0件の表示を撮るため。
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
      "日本時間の0時から9時に登録した項目で起きる。",
      "",
      "1. 0時から9時の間に項目を登録する",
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
 * 撮る前に API から登録する見本のプロダクト。作った順にサイドバーへ並ぶ。
 *
 * 最初のプロダクトは、リポジトリも作業項目もない。`/products/:empty-id` と `/products/:empty-id/settings` で撮る。
 * 最初のプロダクトの拡張リポジトリは、中身が正しくない(`FIRST_EXTENSION_ORIGIN`)。設定の画面に、その理由の帯が写る。
 * 2つ目はリポジトリと作業項目がある。`/products/:id` と `/products/:id/settings` で撮る。サイドバーでは、こちらが選ばれた状態も写る。
 * リポジトリは、候補の一覧の API から ID を引き、登録の API に ID を渡して登録する。偽の gh は、置き場のあるリポジトリを候補に返す。
 * 「ブログ」は3つのリポジトリと、拡張リポジトリを持つ。
 * 拡張リポジトリは、登録の API とは別の API で結ぶ。「ストア」は結ばない。設定の画面に、結んでいない状態が写る。
 * 3つ目の「ストア」は、一時フォルダの origin(`origins.ts`)を持ち、エージェントの実行を本当に流す。
 * 最初のプロダクトは、Issue のラベルの接頭辞を決めている。設定の画面に、決めた状態が写る。
 * 「ブログ」と「ストア」は、blog-api を同じラベルで分け合う。「Issue と PR のラベル」の節に、知らせが写る。
 */
export const SEED_PRODUCTS: readonly {
  readonly name: string;
  readonly repositories: readonly string[];
  /** 結ぶ拡張リポジトリの `owner/name`。省くと結ばない。 */
  readonly extension?: string;
  /** 決める Issue のラベルの接頭辞。省くと決めず、ファクトリー全体の接頭辞に合わせる。 */
  readonly issueLabelPrefix?: string;
}[] = [
  {
    name: "afk-factory",
    repositories: [],
    extension: FIRST_EXTENSION,
    issueLabelPrefix: "factory",
  },
  {
    name: "ブログ",
    repositories: ["acme/blog-web", "acme/blog-api", "acme/blog-worker"],
    extension: BLOG_EXTENSION,
  },
  {
    name: STORE_PRODUCT,
    // 「ブログ」の blog-api も登録する。2つのプロダクトが同じリポジトリを、同じラベルで分け合う状態を、設定の画面の「Issue と PR のラベル」の節に写すため。
    // 作業項目は付けず、実行も流さない。ほかの画面に写るのは、追加のダイアログのリポジトリの選択肢だけである。
    repositories: [
      ...STORE_ORIGINS.map((origin) => origin.fullName),
      SHARED_BLOG_REPOSITORY,
    ],
  },
];

/**
 * MCP の入口(`POST /mcp` の `add_work_item`)から、保留で足す見本の作業項目。
 *
 * 詳細の画面の「追加元」の行を撮る。保留で足すので、着手の順に流れない。
 * プロダクトは付けない。プロダクトのページの件数と順位に、手を触れないため。
 */
export const MCP_WORK_ITEM = {
  title: "Claude のセッションから積んだ、依存パッケージの更新の確認",
  kind: "chore",
  description: "更新できるパッケージを調べて、一覧にまとめる。",
} as const;

/**
 * ラベルを付けた Issue の見本。偽の gh の置き場に書き、Issue からの追加の回が、作業項目として足す。
 *
 * - `decided`: 「ブログ」だけが登録した blog-web の Issue。プロダクトとリポジトリが決まった項目になる
 * - `undecided`: 「ブログ」と「ストア」が、同じラベルで分け合う blog-api の Issue。プロダクトを未定にした項目になる
 * - `closed`: 「ブログ」だけが登録した blog-worker の Issue。足した後に閉じ、着手する前に、ファクトリーが項目を中止にする
 *   - 3つの項目の番号を動かさないよう、足す順で最後になる blog-worker に置く
 *
 * ラベルを付けた時刻は、見本を登録するより前の固定の時刻にする。
 * 足した項目は、ほかの項目の番号と順位を動かさないよう、流れの最後に足される。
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
 * 足した後に起きた、`ISSUE_WORK_ITEMS.decided` の Issue の変化の見本。本文の編集と、コメント3件である。
 *
 * - `other`: ほかの人のコメント。知らせに数える
 * - `viewer`: ログインしているユーザー自身が書いた、ふつうのコメント。知らせに数える
 * - `factory`: ファクトリーが足したことを知らせたコメント(1行目が見えない印)。知らせに数えない
 *
 * 知らせは「本文が編集され、新しいコメントが2件あります」になる。
 * 時刻は、足した後でなければ数えないので、流し方(`flow.ts`)が、足した後の時刻を付ける。
 * ここには、文だけを置く。画面には、文が出ない。出ないことを、撮影で確かめる。
 */
export const ISSUE_CHANGES = {
  comments: [
    {
      id: "IC_blog_web_14_notice",
      author: "viewer",
      body: `${FACTORY_POST_MARKER}\nafk-factory がこの Issue を作業項目として足しました。`,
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
 * 変更は要らないと結論して止まる、GitHub の Issue の見本。`STOP_ITEMS` の題で、偽の claude が見分ける。
 *
 * - `unchanged`: store-api の Issue。手つかずで入力待ちになり、カードに「元の Issue も閉じる」が出る。入力待ちのまま残す
 * - `done`: store-api の Issue。流し方(`flow.ts`)が、元の Issue も閉じて完了にする。偽の gh の置き場の Issue が、閉じた状態になる
 *
 * ほかの項目の番号を動かさないよう、最後に足す(`noChangeDone` の次)。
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
 * 実装の前に書かせる流れを、誰が選んだかを撮るための、GitHub の Issue の見本。5件とも store-api の Issue で、保留で足して、着手させない。
 *
 * - `chosen`: ファクトリーが、要件から始める流れを、80字ほどの理由つきで選んだ項目。詳細の「実装の前に」の行の下に、理由が写る
 * - `noReason`: ファクトリーが、要件から始める流れを、理由なしで選んだ項目。「ファクトリーが選びました」だけが写る
 * - `unjudged`: 誰も選んでいない項目。編集のダイアログの「ファクトリーに任せる」が、入った形で写る
 * - `human`: 人が、設計から始める流れを選んだ項目。編集のダイアログの「ファクトリーに任せる」が、切れた形で写る
 * - `judgedNothing`: ファクトリーが判断を試みて、何も選べなかった項目。判断し直されないので、「ファクトリーに任せる」は切れた形で写る
 *
 * 選びは、偽の gh では作れないので、足した後に、保存先へ書く(`pattern-fixtures.ts`)。人の選びは、人の入口の API で書く。
 * ほかの項目の番号を動かさないよう、最後に足す(`postMergeFailed` の次)。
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
 * 着手の前に、ファクトリーが要件から始めるパターンを選ぶ、GitHub の Issue の見本。
 *
 * 説明に「決めること」の節があり、決まっていない点が残っている。偽の claude が、開いた決めごとがあると答える(`readiness-fixtures.ts`)。
 * store-web の Issue で、足す順は最後にする。ほかの項目の番号を動かさないため。
 * 確認待ちの上限に達しているので、選んだ後も、待機中のまま残る。
 */
export const ISSUE_ROUTED_ITEM = {
  repository: "acme/store-web",
  issue: {
    id: "I_store_web_31",
    number: 31,
    title: "商品の詳細に、在庫の残りを出す",
    body: [
      "商品の詳細に、在庫の残りが分かる表示を足したい。",
      "",
      "## 決めること",
      "",
      "- 残りの数を、そのまま出すか、「残りわずか」とだけ出すか",
      "- 在庫が0のとき、買うボタンを隠すか、無効にするか",
    ].join("\n"),
    labeledAt: "2026-12-01T10:30:00.000Z",
  },
} as const;

/**
 * 「ストア」の見本の作業項目。流し方(`flow.ts`)が、役ごとに決まった時に足して、状態を作る。
 *
 * - `review`、`merged`、`closed`: store-web で PR まで進める。後で、`merged` は完了に、`closed` は中止になる。
 *   変更の危険度は、`review` と `closed` が高(migration と依存の宣言)、`merged` が中(型検査の設定)になる(`risk-fixtures.ts`)
 * - `defect`: store-web の不具合の項目。完了した `merged` を原因の項目として結ぶ(流し方が、`merged` の ID を足して送る)。保留で足すので、着手しない。
 *   原因の項目と見つかった不具合の、2つの行(詳細の右の欄)と、追加と編集のダイアログの「原因の項目」の欄を撮る。ほかの項目の番号を動かさないよう、最後に足す
 * - `failed`: store-api で、偽の claude が結果を出さずに終わり、`agent_error` で失敗する(検証の失敗は入力待ちになるので、この項目では使わない)
 * - `awaitingInput`: store-api で、検証が通らず、偽の claude の最後の文が問いになる。入力待ちで止まる。
 *   ほかの項目の番号を動かさないよう、最後に足す(`conflict` の次)
 * - `closingStop`: store-api で、`awaitingInput` と同じ止まり方をする。偽の claude が、コミットのメッセージに閉じる語を書き、カードに、閉じる Issue の参照が写る。
 * - `checksRepeat`: store-api で、問いを書かない項目。1回目の呼び出しで金額の上限に近い費用を使うので、検証が通らなくても、直しを始めずに入力待ちで止まる(`stop-fixtures.ts`)。
 *   `awaitingInput` と `closingStop` と合わせて、検証 `test` が通らない失敗が、3つの項目で、3回続く。起動し直した直後の回が、改善の提案を足す元になる。
 *   ほかの項目の番号を動かさないよう、最後に足す(`closingStop` の次)
 * - `unchangedStop`: store-api で、偽の claude が何もコミットせず、変更は要らないと結論する。手つかずのまま入力待ちで止まり、カードに「変更不要で完了にする」が出る。
 *   ほかの項目の番号を動かさないよう、最後に足す(レビューの項目の次)
 * - `noChangeDone`: `unchangedStop` と同じ止まり方をし、流し方(`flow.ts`)が、変更不要で完了にする。知らせの帯の完了の理由を撮る
 * - `missingConfig`: store-docs に設定のファイルがなく、「.afk-factory/config.json がありません」の印が付く
 * - `setup`: store-site の初期設定。偽の claude が設定のファイルを足し、PR まで進んで確認待ちになる。普通の項目と同じ状況のタブを撮る
 * - `invalidConfig`: store-search の設定のファイルの形が正しくなく、着手できない印と、誤りの場所の並びが付く
 * - `noPush`: store-mobile の権限を外した後に、着手の前の確かめで「リポジトリに push できません」の印が付く
 * - `paused`、`canceled`: store-admin で、エージェントが動き出した後に、利用者が一時停止と中止にする
 * - `running`: store-admin で、エージェントが止められるまで動き続ける
 * - `conflict`: store-web で PR まで進み、PR が既定のブランチと衝突していると書かれる。状況のタブの知らせの「衝突の解消を頼む」を撮る。
 *   ほかの項目の番号を動かさないよう、最後に足す。最後に、衝突の解消を頼み、枠が空かないので並んだまま残る(頼んだ後の画面を撮る)
 * - `postMergeWaiting`、`postMergeFailed`: store-web で PR まで進み、流し方が、マージしたものとして答えさせる。
 *   前者は、マージのコミットのチェックが終わらず、「マージ後の CI 待ち」のまま残る。後者は、チェックが失敗し、要対応の知らせと「完了にする」が出る。
 *   `merged` は、チェックが通って完了になる。ほかの項目の番号を動かさないよう、最後に足す(`checksRepeat` の次)
 * - `investigationLong`: 調査の項目。調査内容が上限を超える報告を返し、ファクトリーが切って、確認待ちで終わる(省いたことを伝える一行を撮る)
 * - `investigationBroken`: 調査の項目。報告に使える文がなく、報告で失敗する(状況のタブの、失敗した調査の回を撮る)
 * - `investigation`、`investigationPlain`、`investigationDone`: 調査の項目。コードを変えず、PR も作らずに、確認待ちで終わる(`investigation-fixtures.ts` の報告を返す)。
 *   `investigation` は決まった形の報告、`investigationPlain` は決まった形で書けず平文だけの報告。どちらも確認待ちのまま残る。
 *   `investigationDone` は、決まった形の報告を、項目の完了にする(人が結果を読んだ後の画面を撮る)
 * - `auditClean`: 調査の項目。流し方が、本物の足す回の後に、追加元を `audit` に書き換えて足す。「問題なし」の報告を返し、確認待ちを通らずに完了になる(知らせの帯の完了の理由を撮る)
 * - `auditRecorded`: 調査の項目。`auditClean` と同じく、流し方が、追加元を `audit` に書き換えて足す。ファクトリー側の指摘を1件だけ返し、改善案に記録して、確認待ちを通らずに完了になる(知らせの帯の完了の理由を撮る)。
 *   本物の監査が挙げた案(#2)と同じ題に寄せるので、本物の監査より後に着手させる
 * - `revised`: store-web で PR まで進み、3回続けて修正の依頼を出して、そのつど直して確認待ちに戻る。依頼のダイアログの、修正が続いているという添え書きを撮る
 * - `failedRevision`: store-web で PR まで進む。その後、origin のブランチの履歴を書き換え、修正の依頼を出すと、ブランチの食い違いで失敗する。確認待ちのまま残る
 * - `revision`: store-web で PR まで進む。最後に修正の依頼を出し、止められるまで動く `running` が枠を取っているので、並んだまま残る。
 *   最後に、`running` を一時停止して枠を空けると、依頼が始まり、止められるまで動く(修正の実行が進行中の画面)
 */
export const STORE_WORK_ITEMS = {
  review: {
    title: RISK_TITLES.high,
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "在庫が5個以下のときは、数を強調して出す。",
  },
  merged: {
    title: RISK_TITLES.medium,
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
  closed: {
    title: RISK_TITLES.closed,
    kind: "chore",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "",
  },
  failed: {
    title: STOP_ITEMS.failed.title,
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-api",
    description: STOP_ITEMS.failed.description,
  },
  missingConfig: {
    title: "API の説明に、注文の取り消しの手順を足す",
    kind: "chore",
    product: STORE_PRODUCT,
    repository: "acme/store-docs",
    description: "",
  },
  setup: {
    title: "acme/store-site の初期設定",
    kind: "setup",
    product: STORE_PRODUCT,
    repository: "acme/store-site",
    description: [
      "## 目的",
      "",
      "store-site で、作業項目を進められるようにする。",
      "",
      "## 変えないこと",
      "",
      "パッケージ管理は bun を使う。npm は使わない。",
    ].join("\n"),
  },
  conflict: {
    title: "注文の履歴に、期間での絞り込みを足す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "期間は、30日、90日、1年から選べるようにする。",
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
  invalidConfig: {
    title: "商品の検索に、絞り込みの条件を足す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-search",
    description: "",
  },
  noPush: {
    title: "スマホのアプリに、注文の履歴の画面を足す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-mobile",
    description: "",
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
  revision: {
    title: "商品の検索結果に、並べ替えの選択を足す",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: "新しい順、安い順、高い順から選べるようにする。",
  },
  investigation: {
    title: INVESTIGATION_ITEMS.cart.title,
    kind: "investigation",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: INVESTIGATION_ITEMS.cart.description,
  },
  investigationPlain: {
    title: INVESTIGATION_ITEMS.logging.title,
    kind: "investigation",
    product: STORE_PRODUCT,
    repository: "acme/store-api",
    description: INVESTIGATION_ITEMS.logging.description,
  },
  investigationLong: {
    title: INVESTIGATION_ITEMS.long.title,
    kind: "investigation",
    product: STORE_PRODUCT,
    repository: "acme/store-api",
    description: INVESTIGATION_ITEMS.long.description,
  },
  investigationBroken: {
    title: INVESTIGATION_ITEMS.broken.title,
    kind: "investigation",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: INVESTIGATION_ITEMS.broken.description,
  },
  investigationDone: {
    title: INVESTIGATION_ITEMS.search.title,
    kind: "investigation",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: INVESTIGATION_ITEMS.search.description,
  },
  auditClean: {
    title: AUDIT_CLEAN_ITEM.title,
    kind: "investigation",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: AUDIT_CLEAN_ITEM.description,
  },
  auditRecorded: {
    title: AUDIT_RECORDED_ITEM.title,
    kind: "investigation",
    product: STORE_PRODUCT,
    repository: "acme/store-web",
    description: AUDIT_RECORDED_ITEM.description,
  },
  running: {
    title: "管理画面に、返品の受付の一覧を作る",
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-admin",
    description: "受け付けた日の新しい順に並べる。",
  },
  awaitingInput: {
    title: STOP_ITEMS.awaitingInput.title,
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-api",
    description: STOP_ITEMS.awaitingInput.description,
  },
  closingStop: {
    title: STOP_ITEMS.closingStop.title,
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-api",
    description: STOP_ITEMS.closingStop.description,
  },
  checksRepeat: {
    title: STOP_ITEMS.checksRepeat.title,
    kind: "feature",
    product: STORE_PRODUCT,
    repository: "acme/store-api",
    description: STOP_ITEMS.checksRepeat.description,
  },
  unchangedStop: {
    title: STOP_ITEMS.unchangedStop.title,
    kind: "bug",
    product: STORE_PRODUCT,
    repository: "acme/store-api",
    description: STOP_ITEMS.unchangedStop.description,
  },
  noChangeDone: {
    title: STOP_ITEMS.noChangeDone.title,
    kind: "bug",
    product: STORE_PRODUCT,
    repository: "acme/store-api",
    description: STOP_ITEMS.noChangeDone.description,
  },
} as const satisfies Record<string, SeedWorkItem>;

/**
 * ワークフローを書き換える、「ブログ」の作業項目。blog-worker で流し、push の前で、ワークフローの変更で一時停止になる。
 *
 * 状況のタブの「ワークフローの変更」の節と、一覧の一時停止の行を撮るため。
 */
export const CI_FILES_WORK_ITEM: SeedWorkItem = {
  title: "PR ごとに、プレビューの環境へ自動で配置する",
  kind: "chore",
  product: "ブログ",
  repository: "acme/blog-worker",
  description: "配置には、既存の `scripts/deploy.sh` を使う。",
};

/**
 * 「ストア」の項目に出す、修正の依頼の内容。流し方(`flow.ts`)が、API から出す。
 *
 * - `revised`: 3回続けて出す依頼。そのつど直して、確認待ちに戻る
 * - `failedRevision`: ブランチの履歴を書き換えた後に出す依頼。失敗する
 * - `revision`: 最後に出す依頼。折り返しと行の区切りが写るよう、長い文と2行にする。実行の枠が空くまで並び、後で始まる
 * - `answered`: `merged` の項目に出す質問。末尾が「?」なので、偽の claude は、コミットせずに「回答」で答える
 * - `declined`: `closed` の項目に出す頼み。「書き直」を含むので、偽の claude は、コミットせずに「見送り」で答える
 *
 * `answered` と `declined` を出した後に、その項目の PR が、マージされるか閉じられる。答えは、項目が終わった後の状況のタブに残る。
 * 確認待ちの項目に出すと、一覧の行が変わるため、後で終わる2項目に出す。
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
  revision: [
    "並べ替えの選択は、検索結果の見出しの右に置いてください。狭い画面では、見出しの下の行に移して、押しやすい大きさにしてください。",
    "選んだ順は、次に開いたときも覚えておいてください。",
  ].join("\n"),
} as const;

/** PR に付ける、GitHub のコメント1件。偽の gh が答える。ID と `databaseId` は、PR をまたいで重ならない値にする。 */
export type SeedGithubComment = FakeCommentsFile["comments"][number];

/**
 * 「ストア」の項目の PR に付ける、GitHub のコメント。流し方(`flow.ts`)が、偽の gh の置き場に書く。
 *
 * - `answered`: `merged` の項目。画面からの質問に答えた後に、行コメントと会話のコメントを1件ずつ置く。どちらも末尾が「?」なので、コミットせずに答える
 * - `revised`: `revised` の項目。3回に分けて、会話の質問を1件ずつ置く。そのつど受け取って答え、画面からの依頼を挟まずに3回続けて、受け取りが止まる
 * - `declined`: `closed` の項目。見送られる頼みを出した後に、会話のコメントを1件置く。「書き直」を含むので見送り、答えは外の資料を案内するので、ファクトリーが返信を止める
 * - `revision`: `revision` の項目。行コメントと会話のコメントを1件ずつ置く。実行の枠が埋まっている間は、並んだままになる
 */
export const GITHUB_COMMENTS = {
  answered: [
    {
      kind: "review_comment",
      id: "PRRC_answered_1",
      databaseId: 5001,
      body: "ここで送料を足す前の額を返しているのは、意図したものですか?",
      path: "src/cart/total.ts",
      line: 42,
      diffHunk: [
        "@@ -38,7 +38,7 @@ export function cartTotal(cart: Cart): number {",
        "   const items = sumItems(cart);",
        "-  return items;",
        "+  return items + shippingFee(cart);",
        " }",
      ].join("\n"),
    },
    {
      kind: "issue_comment",
      id: "IC_answered_1",
      databaseId: 5002,
      body: "送料が0円のときも、同じ処理を通りますか?",
    },
  ],
  revised: [
    {
      kind: "issue_comment",
      id: "IC_revised_1",
      databaseId: 5101,
      body: "件名の長さに、上限はありますか?",
    },
    {
      kind: "issue_comment",
      id: "IC_revised_2",
      databaseId: 5102,
      body: "注文番号が6桁を超えたときは、どうなりますか?",
    },
    {
      kind: "issue_comment",
      id: "IC_revised_3",
      databaseId: 5103,
      body: "英語版の件名は、どのファイルで決めていますか?",
    },
  ],
  declined: [
    {
      kind: "issue_comment",
      id: "IC_declined_1",
      databaseId: 5301,
      body: "画像の読み込みは、別のライブラリに書き直してもらえますか。",
    },
  ],
  revision: [
    {
      kind: "review_comment",
      id: "PRRC_revision_1",
      databaseId: 5201,
      body: "並べ替えの順は、`sortKey` の引数で受け取る形にしてください。",
      path: "src/search/sort.ts",
      line: 18,
      diffHunk: [
        "@@ -12,6 +12,10 @@ export function sortResults(results: Result[]) {",
        "   return results;",
        " }",
        "+",
        "+export function sortBy(results: Result[], order: Order) {",
        "+  return [...results].sort(compare(order));",
        "+}",
      ].join("\n"),
    },
    {
      kind: "issue_comment",
      id: "IC_revision_1",
      databaseId: 5202,
      body: "選んだ順を覚える先は、localStorage でよいと思います。",
    },
  ],
} as const satisfies Record<string, readonly SeedGithubComment[]>;
