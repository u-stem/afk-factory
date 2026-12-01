import type { AddWorkItemBody } from "@/client/features/work-items/api/work-items-api";

/**
 * 撮る前に API から登録する見本の作業項目。最初の項目を、詳細の画面で撮る。
 *
 * 長いタイトルの折り返し、複数行の説明、説明のない項目、条件の件数の違いが画像に出るようにしている。
 */
export const SEED_WORK_ITEMS: readonly AddWorkItemBody[] = [
  {
    title:
      "パスワードを忘れたときに、メールで届くリンクから新しいパスワードを決められるようにする",
    kind: "feature",
    description:
      "ログイン画面に「パスワードを忘れた」のリンクを置く。\n届いたリンクは 30 分で無効にする。\n\nメールの送信には、既存の通知の仕組みを使う。",
    acceptanceCriteria: [
      "ログイン画面から、再設定のメールを送れる",
      "メールのリンクから、新しいパスワードを決められる",
      "30 分を過ぎたリンクでは、再設定できないことを伝える",
    ],
  },
  {
    title: "一覧の登録日が、日付の変わり目で前の日になる",
    kind: "bug",
    description: "日本時間の 0 時から 9 時に登録した項目で起きる。",
    acceptanceCriteria: [
      "登録した日の日付が、一覧に出る",
      "詳細の登録日時と、一覧の日付が揃う",
    ],
  },
  {
    title: "依存パッケージを最新に揃える",
    kind: "chore",
    description: "",
    acceptanceCriteria: ["すべての確認のコマンドが通る"],
  },
];
