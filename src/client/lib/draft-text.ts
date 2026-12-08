import {
  code,
  codeAfterBreak,
  plain,
  type TextPart,
} from "@/client/lib/text-parts";
import type { PreparationNotice, ShownDraft } from "@/shared/api-types";

type DraftCommandSummary = ShownDraft["setup"][number];
type ExcludedSummary = ShownDraft["excluded"][number];

/** 確かめが落ちたか、変更が残ったか、案を作った後に変わった知らせ。 */
type ReturnedNotice = Extract<
  PreparationNotice,
  { readonly kind: "check_failed" | "leftover" | "changed" }
>;

/**
 * 設定の案の本文の頭の文。承認待ちの帯が使う。
 *
 * パス(`.afk-factory/config.json`、`CLAUDE.md`)は、本文にここで1度だけ出す。
 * 理由と出どころが、エージェントの確かめていない説明であることも、ここで伝える。
 *
 * @param hasClaudeMd 案に `CLAUDE.md` の案があるか。あれば、足す2つのファイルを並べる。
 * @returns 文の片。
 */
export function preparationLead(hasClaudeMd: boolean): readonly TextPart[] {
  return [
    plain("エージェントがリポジトリを読んで作った "),
    code(".afk-factory/config.json"),
    ...(hasClaudeMd ? [plain(" と "), code("CLAUDE.md")] : []),
    plain(
      " の案です。理由と出どころはエージェントの説明で、ファクトリーは確かめていません。",
    ),
  ];
}

/**
 * 設定の案の節の見出しと、キー(設定のファイルの名前)と、いつ流すかの1行。見出しは日本語、キーは右にコードの字体で添える。
 * 「設定の案」の節と、承認のダイアログが、同じ見出しを使う。
 */
export const DRAFT_SECTIONS = {
  setup: {
    title: "着手の前に流すコマンド",
    key: "setup",
    note: "作業のフォルダを作るたびに、上から順に流します。",
  },
  checks: {
    title: "検証",
    key: "checks",
    note: "実装の後に流し、すべて通ったら PR にします。",
  },
  excluded: {
    title: "入れなかったコマンド",
    key: null,
    note: null,
  },
  prTemplate: {
    title: "PR のテンプレート",
    key: "prTemplate",
    note: null,
  },
  protectedPaths: {
    title: "人の確認が要るパス",
    key: "protectedPaths",
    note: null,
  },
  claudeMd: {
    title: "エージェントへの指示（全文）",
    key: "CLAUDE.md",
    note: null,
  },
} as const;

/** 検証の列の見出し(表と、承認のダイアログ)。名前はコマンドの箱の外に、ふつうの字で出し、コマンドの一部と読めないようにする。 */
export const CHECKS_COLUMN_HEADINGS = {
  name: "確かめること",
  run: "コマンド",
} as const;

/** `CLAUDE.md` の案の節の小見出し。 */
export const CLAUDE_MD_TITLE = "CLAUDE.md の案";

/** 承認で `CLAUDE.md` を足さないと決めたときに、小見出しの横に出す文。 */
export const CLAUDE_MD_EXCLUDED_TEXT = "足さない";

/** 承認待ちの帯の本文の頭の文の次に出す、エージェントが挙げた、人に判断してほしい点の小見出し。 */
export const REVIEW_POINTS_TITLE = "判断が要る点";

/**
 * コマンドの下に出す、出どころと理由の文。出どころがなければ、理由だけにする。
 *
 * 人が直したコマンドには、エージェントの理由の代わりに「直したもの」と出す。
 *
 * @param command エージェントが書いた、出どころと理由と、人が直したか。人が直したコマンドは、出どころと理由を持たない。
 * @returns 文の片。パスと場所は名前の片にする。直しておらず、理由がなければ空。
 */
export function commandNoteParts(
  command: Pick<DraftCommandSummary, "source" | "reason" | "edited">,
): TextPart[] {
  const { source, reason, edited } = command;
  if (edited) return [plain("直したもの")];
  if (reason === null) return [];
  if (source === null) return [plain(reason)];
  return [
    code(source.path),
    // 場所の名前の前で改行してよい。パスと場所がつながって1行に収まらないとき、場所の名前を途中で折らないため。
    ...(source.key === null ? [] : [plain(" の "), codeAfterBreak(source.key)]),
    plain(" から"),
    // 「·」が行の頭に来ないよう、前の空白は改行しない空白にする。
    // 片を分けるのは、1つの片の中では、文節の切れ目(`Phrases`)が「·」の前に入るため。
    plain("\u00a0· "),
    plain(reason),
  ];
}

// ファクトリーが外した決まりごとの文。エージェントが入れた理由の代わりに出す。
// PR の本文の同じ文は `src/server/domain/preparation-pr.ts` の `FACTORY_EXCLUSION_TEXTS` にある。変えるときは揃える。
const FACTORY_EXCLUSION_TEXTS = {
  shell_symbols:
    "シェルの記号を含むので、ファクトリーが外しました。必要なら手で足してください。",
  no_op:
    "検証はコミット済みのきれいな作業ツリーで流れ、何も確かめないので、ファクトリーが外しました。",
} as const satisfies Record<
  Extract<ExcludedSummary, { by: "factory" }>["rule"],
  string
>;

/**
 * 入れなかったコマンドの下に出す文。
 *
 * エージェントが外したものは、その理由を出す。
 * ファクトリーが外したものは、エージェントが入れた理由の代わりに、外した理由を出す。シェルの記号で外したものには、手で足せることも出す。
 *
 * @param command 入れなかったコマンド。
 * @returns 文の片。
 */
export function excludedNoteParts(command: ExcludedSummary): TextPart[] {
  return command.by === "agent"
    ? [plain(command.reason)]
    : [plain(FACTORY_EXCLUSION_TEXTS[command.rule])];
}

/**
 * 作り直しで消えた検証の文。
 *
 * @param names 前の案にあり、この案にない検証の名前。
 * @returns 文の片。名前は名前の片にし、「、」で区切る。
 */
export function removedChecksParts(names: readonly string[]): TextPart[] {
  return [
    plain("消えた検証: "),
    ...names.flatMap((name, index) =>
      index === 0 ? [code(name)] : [plain("、"), code(name)],
    ),
  ];
}

/** 落ちたコマンドが何も出力しなかったときに、空の箱の代わりに出す文。 */
export const NOTICE_NO_OUTPUT_TEXT = "コマンドは何も出力しませんでした。";

/**
 * 知らせのパスの並びを、サーバーが上限で切ったときの文。並びの後に出す。
 *
 * @param count 並べたパスの数。
 * @returns 日本語の文。
 */
export function truncatedPathsText(count: number): string {
  return `最初の ${count} 件だけを並べています。`;
}

/**
 * 確かめが通らずに承認待ちへ戻った理由の、何が起きたかの文。
 *
 * 次にすることの案内は、押すボタンの名前が画面ごとに違うので、呼び出し側が決める。
 *
 * @param notice 承認待ちへ戻った理由。
 * @returns 文の片。落ちた検証の名前、段階、パスの案内は、名前の片にする。
 */
export function returnedNoticeSummary(
  notice: ReturnedNotice,
): readonly TextPart[] {
  switch (notice.kind) {
    case "check_failed":
      return notice.name === null
        ? [
            plain("確かめで、"),
            code(notice.phase),
            plain(" のコマンドが通りませんでした。"),
          ]
        : [
            plain("確かめで、検証 "),
            code(notice.name),
            plain(" が通りませんでした。"),
          ];
    case "leftover":
      return [
        plain("確かめで、"),
        code(notice.phase),
        plain(" の後に、作業ツリーに変更が残りました。"),
      ];
    case "changed":
      return [
        plain("案を作った後に、既定のブランチで次のパスが変わりました。"),
      ];
  }
}

/**
 * 落ちたコマンドの出力を、箱に出す形にする。
 *
 * @param outputTail 出力の末尾。
 * @returns 空白しかなければ `no_output`。あれば、そのまま出す。
 */
export function checkOutput(
  outputTail: string,
): { readonly output: string } | "no_output" {
  return outputTail.trim() === "" ? "no_output" : { output: outputTail };
}
