/** 設計の要点の見本。見本の設計(`gate-document-fixtures.ts`)に書いてあることだけを、まとめてある。 */

import type { RecordedOverview } from "@/server/domain/design-overview";
import { createSqliteDesignOverviewRepository } from "@/server/infrastructure/db/sqlite-design-overview-repository";

import type { ShowcaseContext } from "./context";
import {
  combinedDesignOutput,
  combinedRequirementsOutput,
  designOutput,
} from "./gate-document-fixtures";

/** まとめた門の見本の設計(`combinedDesignOutput`)の要点。取り返しがつかないことと、流れの図を持つ。 */
export const COMBINED_GATE_OVERVIEW: RecordedOverview = {
  headline: "在庫が決めた数を下回ったら、店の人にメールで知らせる",
  reason: "在庫が少なくなっても、店の人は画面を見るまで気づけない",
  irreversible: [
    "商品の「在庫のメモ」を消す。変更を取り消しても、メモは戻らない",
  ],
  change: {
    text: "今は、画面を開いて在庫を見るしかない。この後は、商品ごとに決めた数を下回ると、店の人にメールが届く",
    figure: {
      kind: "flow",
      title: "在庫が減ってから、知らせるまで",
      omits: false,
      trunk: [
        { text: "注文か手直しで在庫が減る", by: "app", added: false },
        { text: "決めた数と比べる", by: "app", added: true },
      ],
      branches: [
        {
          when: "下回った",
          action: "メールを送る。在庫が戻るまで、もう一度は送らない",
        },
        { when: "まだ足りる", action: "何もしない" },
        {
          when: "メールを送れない",
          action: "注文は取り消さない。次に在庫が減ったときに送る",
        },
      ],
    },
  },
  cautions: [
    "今ある商品は、数を決めるまで、どれも知らせが届かない",
    "メールを送れないと、次に在庫が減るまで、知らせが遅れる",
  ],
  rollback: null,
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
  yourTurn: [
    {
      at: "after_merge",
      text: "知らせてほしい商品に、知らせる在庫の数を入れる",
    },
  ],
  notDoing: ["発注は、自動ではしない"],
  alternatives: [
    {
      option: "在庫が減るたびに、毎回知らせる",
      reason: "同じ商品のメールが、何通も届く",
    },
  ],
  requirementPoints: [...combinedRequirementsOutput().openQuestions],
};

const [RANGE_POINT] = designOutput().openQuestions;

/** 承認して進んだ見本の設計(`designOutput`)の要点。出力の見本と、人が答えた問いを持つ。 */
export const APPROVED_OVERVIEW: RecordedOverview = {
  headline: "注文の履歴を、期間を選んでファイルに書き出せる",
  reason: "注文の履歴は、画面で見るだけで、手元に残せない",
  irreversible: [],
  change: {
    text: "履歴の画面に「CSV で書き出す」のボタンが増え、選んだ期間の注文が、1つのファイルになる",
    figure: {
      kind: "sample",
      title: "書き出したファイルの中身",
      omits: false,
      lines: [
        { text: "番号,日時,合計,状態", added: false },
        { text: '1024,2026-12-20 10:15,"¥3,200",確定', added: false },
        { text: '1025,2026-12-20 11:40,"¥980",取り消し', added: false },
      ],
    },
  },
  cautions: ["取り消した注文も、一覧と同じく書き出す"],
  rollback: null,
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
  yourTurn: [],
  notDoing: [],
  alternatives: [],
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

/** 書き直した設計(`redoneDesignOutput`)の要点。画面のモックアップがあるので、図を持たない。 */
export const REDONE_OVERVIEW: RecordedOverview = {
  headline: "注文の履歴を、お客さんの名前で絞り込める",
  reason: "すべての注文が並ぶだけで、目当ての注文を名前で探せない",
  irreversible: [],
  change: {
    text: "名前を入れると、読み込み済みの一覧から、その名前を含む注文だけが並ぶ。大文字と小文字は区別しない",
    figure: null,
  },
  cautions: [],
  rollback: null,
  questions: [],
  yourTurn: [],
  notDoing: [],
  alternatives: [],
  requirementPoints: [],
};

/**
 * 設計の要点を足す。サーバーと同じく、設計を書いた後、確認で止まる前に足す。
 *
 * @param context 見本を書く道具。
 * @param input `runKey` は、設計を書いた実行の鍵。`agoMinutes` は、今から何分前か。
 * @param overview 設計の要点。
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
