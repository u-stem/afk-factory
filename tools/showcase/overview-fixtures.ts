/** 設計の図解の見本。見本の設計(`gate-document-fixtures.ts`)に書いてあることだけを、図にしてある。 */

import type { RecordedOverview } from "@/server/domain/design-overview";
import { createSqliteDesignOverviewRepository } from "@/server/infrastructure/db/sqlite-design-overview-repository";

import type { ShowcaseContext } from "./context";
import {
  combinedDesignOutput,
  combinedRequirementsOutput,
  designOutput,
} from "./gate-document-fixtures";

/** まとめた門の見本の設計(`combinedDesignOutput`)の図解。流れ、表、短い語の並びを持つ。 */
export const COMBINED_GATE_OVERVIEW: RecordedOverview = {
  headline: "在庫が決めた数を下回ったら、店の人にメールで知らせる。",
  before: "在庫が少なくなっても、店の人は画面を見るまで気づかない。",
  after: "在庫が決めた数を下回ると、店の人にメールが届く。",
  blocks: [
    {
      kind: "flow",
      title: "在庫が減ってから知らせるまで",
      trunk: [
        { text: "注文の確定・手での修正", tone: "plain" },
        { text: "在庫を減らす", tone: "plain" },
        { text: "決めた数と比べる", tone: "main" },
      ],
      branches: [
        {
          when: { text: "下回った", tone: "main" },
          action: "店の人にメールを送る",
          note: "在庫が戻るまで、もう一度は送らない",
          result: { text: "通知済み", tone: "good" },
        },
        {
          when: { text: "まだ足りる", tone: "plain" },
          action: "何もしない",
          note: null,
          result: null,
        },
        {
          when: { text: "メールを送れない", tone: "caution" },
          action: "注文の確定は取り消さない",
          note: "次に在庫が減ったときに、もう一度送る",
          result: { text: "知らせが遅れる", tone: "caution" },
        },
      ],
    },
    {
      kind: "table",
      title: "商品ごとの数の決め方",
      head: ["決めた数", "知らせるとき"],
      rows: [
        [
          { text: "空", tone: "plain" },
          { text: "知らせない（今ある商品は、すべて空）", tone: "plain" },
        ],
        [
          { text: "0", tone: "plain" },
          { text: "なくなったとき", tone: "plain" },
        ],
        [
          { text: "5", tone: "plain" },
          { text: "5個を下回ったとき", tone: "plain" },
        ],
      ],
    },
    {
      kind: "tags",
      title: "店の人がすること",
      items: [{ text: "商品ごとに数を決める", tone: "person" }],
    },
    {
      kind: "tags",
      title: "今回はしないこと",
      items: [{ text: "発注の自動化", tone: "plain" }],
    },
  ],
  questions: [
    {
      text: "数を決めていない商品は、どうしますか？",
      options: ["知らせない", "5個で知らせる"],
      recommended: 1,
      reason: "今ある商品は、どれも数を決めていないため。",
      points: [...combinedRequirementsOutput().openQuestions],
      when: null,
      redoOptions: [],
    },
    {
      text: "メールは、いつ送りますか？",
      options: ["注文の確定のたび", "1日1回まとめて"],
      recommended: 1,
      reason: "まとめると、気づくのが最大で1日遅れるため。",
      points: [combinedDesignOutput().openQuestions[0]],
      when: null,
      redoOptions: [],
    },
    {
      text: "宛先は、だれにしますか？",
      options: ["店の代表のアドレス", "管理者の全員"],
      recommended: null,
      reason: "店ごとの受け取り方が、リポジトリからは分からないため。",
      points: [combinedDesignOutput().openQuestions[1]],
      when: null,
      redoOptions: [],
    },
    {
      text: "知らせる方法は、どうしますか？",
      options: ["メール", "画面の通知"],
      recommended: 1,
      reason: "店の人は、画面を開いていないことが多いため。",
      points: [combinedDesignOutput().openQuestions[2]],
      when: null,
      redoOptions: [2],
    },
    {
      text: "画面の通知にするとき、いつまで残しますか？",
      options: ["見るまで残す", "1日で消す"],
      recommended: 1,
      reason: "消すと、休みの日の分に気づけないため。",
      points: [combinedDesignOutput().openQuestions[3]],
      when: {
        question: "知らせる方法は、どうしますか？",
        option: "画面の通知",
      },
      redoOptions: [],
    },
    {
      text: "メールの件名は、どうしますか？",
      options: ["商品の名前を入れる"],
      recommended: 1,
      reason: "一覧で、どの商品かが分かるため。",
      points: [combinedDesignOutput().openQuestions[4]],
      when: null,
      redoOptions: [],
    },
  ],
  requirementPoints: [...combinedRequirementsOutput().openQuestions],
};

const [RANGE_POINT] = designOutput().openQuestions;

/** 承認して進んだ見本の設計(`designOutput`)の図解。人が答えた問いを持つ。 */
export const APPROVED_OVERVIEW: RecordedOverview = {
  headline: "注文の履歴を、期間を選んでファイルに書き出せるようにする。",
  before: "注文の履歴は、画面で見るだけで、手元に残せない。",
  after: "期間を選んで、注文の履歴をファイルに書き出せる。",
  blocks: [
    {
      kind: "flow",
      title: "書き出しの流れ",
      trunk: [
        { text: "期間を選ぶ", tone: "person" },
        { text: "書き出す", tone: "main" },
        { text: "ファイルを保存", tone: "good" },
      ],
      branches: [],
    },
  ],
  questions: [
    {
      text: "書き出せる期間は、どこまでにしますか？",
      options: ["30日", "1年"],
      recommended: 1,
      reason: "長い期間は、書き出しに時間がかかるため。",
      points: [RANGE_POINT],
      when: null,
      redoOptions: [],
    },
  ],
  requirementPoints: [],
};

/** 承認して進んだ見本の設計に、人が選んだ答え。勧めと違う選択肢である。 */
export const APPROVED_ANSWERS = [
  {
    question: APPROVED_OVERVIEW.questions[0]?.text ?? "",
    points: [RANGE_POINT],
    answer: "1年",
  },
];

/** 書き直した設計(`redoneDesignOutput`)の図解。手順と数を持つ。 */
export const REDONE_OVERVIEW: RecordedOverview = {
  headline: "注文の履歴を、商品の名前で絞り込めるようにする。",
  before: "注文の履歴は、すべての注文を並べるだけで、名前では探せない。",
  after: "履歴の上の欄に名前を入れると、その名前を含む注文だけが並ぶ。",
  blocks: [
    {
      kind: "steps",
      title: "絞り込みの動き",
      items: [
        { text: "欄に名前を入れる", note: "大文字と小文字は区別しない" },
        { text: "読み込み済みの注文を、すぐに絞る", note: null },
        { text: "一致しなければ「見つかりません」と出す", note: "欄は残る" },
      ],
    },
    {
      kind: "numbers",
      title: "変わる範囲",
      items: [
        { value: "1画面", note: "注文の履歴だけ" },
        { value: "0件", note: "サーバーへの問い合わせは増えない" },
      ],
    },
  ],
  questions: [],
  requirementPoints: [],
};

/**
 * 設計の図解を足す。サーバーと同じく、設計を書いた後、確認で止まる前に足す。
 *
 * @param context 見本を書く道具。
 * @param input `runKey` は、設計を書いた実行の鍵。`agoMinutes` は、今から何分前か。
 * @param overview 図解。
 */
export function recordOverview(
  { db, runId, ago }: ShowcaseContext,
  input: { readonly runKey: string; readonly agoMinutes: number },
  overview: RecordedOverview,
): void {
  createSqliteDesignOverviewRepository(db).record({
    runId: runId(input.runKey),
    overview,
    createdAt: ago(input.agoMinutes),
  });
}
