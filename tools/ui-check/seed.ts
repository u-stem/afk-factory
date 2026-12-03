import type { AddWorkItemBody } from "@/client/features/work-items/api/work-items-api";

/**
 * 見本の作業項目。
 *
 * `product` は、付ける見本のプロダクトの名前(`SEED_PRODUCTS` の `name`)。省くと未定にする。
 * `repository` は、選ぶリポジトリの `owner/name`。省くと選ばない(null)にする。
 */
type SeedWorkItem = Omit<AddWorkItemBody, "productId" | "repository"> & {
  readonly product?: string;
  readonly repository?: string;
};

/**
 * 撮る前に API から登録する見本の作業項目。最初の項目を、詳細の画面で撮る。
 *
 * 長いタイトルの折り返し、Markdown の説明(見出し、チェックリスト、表、コード、リンク)、説明のない項目が画像に出るようにしている。
 * 最初と最後の項目に「ブログ」を付け、間の項目は未定にする。
 * 行のプロダクト名と詳細の属性が写り、プロダクトのページで全体の順位が飛ぶ(1、3)のが写るようにするため。
 * 最初の項目では、「ブログ」の2つのリポジトリから1つを選ぶ。詳細の画面に、リポジトリの属性が写るようにするため。
 * 「afk-factory」には付けない。そのプロダクトのページで、作業項目が 0 件の表示を撮るため。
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
      "届いたリンクは 30 分で無効にする。",
      "",
      "メールの送信には、既存の通知の仕組み(`notify()`)を使う。",
      "",
      "## 完了の条件",
      "",
      "- [ ] ログイン画面から、再設定のメールを送れる",
      "- [ ] メールのリンクから、新しいパスワードを決められる",
      "- [ ] 30 分を過ぎたリンクでは、再設定できないことを伝える",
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
      "日本時間の 0 時から 9 時に登録した項目で起きる。",
      "",
      "1. 0 時から 9 時の間に項目を登録する",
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
 * 撮る前に API から登録する見本の GitHub の owner。登録した順に並ぶ。
 *
 * 2つ登録する。設定画面の一覧に行が並び、リポジトリの欄の例の文が、owner の数を示す形で写るようにするため。
 */
export const SEED_GITHUB_OWNERS: readonly string[] = ["kumo-labs", "acme"];

/**
 * 撮る前に API から登録する見本のプロダクト。作った順にサイドバーへ並ぶ。
 *
 * 最初のプロダクトは、リポジトリも作業項目もない。`/products/:empty-id` と `/products/:empty-id/settings` で撮る。
 * 2つ目はリポジトリと作業項目がある。`/products/:id` と `/products/:id/settings` で撮る。サイドバーでは、こちらが選ばれた状態も写る。
 * リポジトリは、`owner/name` と URL の両方の形で登録する。偽の gh は、受け取った `owner/name` をそのまま返す。
 */
export const SEED_PRODUCTS: readonly {
  readonly name: string;
  readonly repositories: readonly string[];
}[] = [
  { name: "afk-factory", repositories: [] },
  {
    name: "ブログ",
    repositories: ["acme/blog-web", "https://github.com/acme/blog-api"],
  },
];
