import type {
  CiFileEntry,
  CiFileList,
} from "@/client/features/work-items/api/work-items-api";
import { APPROVAL_WORKTREE_MISSING_MESSAGE } from "@/shared/gate-review";

/** 状況のタブの、CI のファイルの節の見出し。 */
export const CI_FILES_HEADING = "ワークフローの変更";

/** 節の最後に置く、承認するボタンの文。 */
export const PUSH_APPROVAL_TEXT = "承認して進める";

/** 一覧を読めなかったときに、一覧の代わりに出す文。 */
export const CI_FILES_LOAD_FAILED_TEXT = "変更を読み込めませんでした";

/** 一覧を読めなかったときに、文の横に置く、読み直すボタンの文。サイドバーの読めなかった一覧と揃える。 */
export const CI_FILES_RELOAD_TEXT = "再読み込み";

/** 画面が見せた後に、止めたコミットが替わっていたときの、エラーのトーストの文。 */
export const CI_FILES_STALE_MESSAGE =
  "変更が新しくなりました。もう一度確認してください。";

/** 畳んだ差分を開くボタンの文。 */
export const SHOW_DIFF_TEXT = "差分を表示";

/** 中身が大きすぎて読まなかったファイルの、一文。 */
export const TOO_LARGE_TEXT = "大きすぎて表示できません";

/** バイナリのファイルの、一文。 */
export const BINARY_TEXT = "バイナリのファイルです";

/**
 * 変更の後に見えない文字が残るファイルに添える、印の意味と、することの文。大きすぎて差分を出せないファイルにも出す。
 *
 * 前からあって、変わった行から離れていることもあるので、ファイルの全体のことだと分かるように書く。
 */
export const HIDDEN_CHARACTERS_TEXT =
  "このファイルには、見えない文字が含まれています（<hidden U+200B> のような印で表示します）。コードを隠すのに使われることがあるので、心当たりがなければ、承認せずに中止してください。";

/**
 * 差分の領域の読み上げの名前。
 *
 * @param path ファイルのパス。
 */
export function diffRegionLabel(path: string): string {
  return `${path} の差分`;
}

const CHANGE_LABELS = {
  added: "追加",
  modified: "変更",
  deleted: "削除",
} as const satisfies Record<CiFileEntry["change"], string>;

// コミットの短い書き方の長さ。サーバーの記録(`SHORT_SHA_LENGTH`)と揃える。
const SHORT_SHA = 7;

// 実行の権限だけが違う、通常のファイルの mode。
const FILE_MODES: ReadonlySet<string> = new Set(["100644", "100755"]);

/**
 * 変わり方の名前(「追加」「変更」「削除」)。
 *
 * @param change 変わり方。
 */
export function changeLabel(change: CiFileEntry["change"]): string {
  return CHANGE_LABELS[change];
}

/**
 * 足した行と消した行の数の、見せる文(`+3 −1`)と読み上げの文(`3行を追加し、1行を削除しました`)。
 *
 * 見せる文には `+` と `−` の印を付ける。色だけで示さないため。
 *
 * @param file ファイルの行の数。
 * @returns 2つの文。数が分からない(バイナリ、サブモジュール)ときは undefined。
 */
export function lineCounts(
  file: Pick<CiFileEntry, "added" | "deleted">,
): { readonly text: string; readonly label: string } | undefined {
  const { added, deleted } = file;
  if (added === null || deleted === null) return undefined;
  return {
    text: `+${added} −${deleted}`,
    label: `${added}行を追加し、${deleted}行を削除しました`,
  };
}

// 前か後の値。ない側は「なし」と書く。コミットは短く書く。
function side(value: string | null, commit: boolean): string {
  if (value === null) return "なし";
  return commit ? value.slice(0, SHORT_SHA) : value;
}

/**
 * 差分で見せられないことを、見出しの下に一文で書く。
 *
 * シンボリックリンクはリンク先の前後、サブモジュールはコミットの前後、バイナリはそのこと、mode の変化はその前後を書く。
 *
 * @param file 一覧の1つのファイル。
 * @returns 一文。差分だけで見せられるなら undefined。
 */
export function fileNote(file: CiFileEntry): string | undefined {
  if (file.link !== null) {
    return `シンボリックリンクです（${side(file.link.before, false)} → ${side(file.link.after, false)}）`;
  }
  if (file.submodule !== null) {
    return `サブモジュールです（${side(file.submodule.before, true)} → ${side(file.submodule.after, true)}）`;
  }
  if (file.binary === true) return BINARY_TEXT;
  if (file.modeChange === null) return undefined;
  const { before, after } = file.modeChange;
  return FILE_MODES.has(before) && FILE_MODES.has(after)
    ? `実行の権限が変わりました（${before} → ${after}）`
    : `ファイルの種類が変わりました（${before} → ${after}）`;
}

/**
 * 一覧に並べなかったファイルの数の文。
 *
 * @param count 並べなかったファイルの数。
 */
export function omittedText(count: number): string {
  return `ほかに${count}ファイルあります`;
}

/**
 * 「承認して進める」を断られた(409)後に、止めた実行の一覧を読み直した結果から、エラーのトーストの文を決める。
 *
 * 止めた実行でなくなっていれば、ほかの画面か要求が許して、もう進んでいる(または中止された)。読み直した画面が伝えるので、文を出さない。
 * 止めたコミットが替わっていれば、見せていない変更があるので、もう一度確かめるよう伝える。
 * 同じままなら、作業のフォルダがないことを伝える。
 *
 * @param shownHead 画面が見せた、止めたコミット。
 * @param reread 読み直した一覧。止めた実行でなくなっていれば undefined。
 * @returns エラーのトーストの文。出さないときは undefined。
 */
export function pushConflictMessage(
  shownHead: string,
  reread: Pick<CiFileList, "head"> | undefined,
): string | undefined {
  if (reread === undefined) return undefined;
  return reread.head === shownHead
    ? APPROVAL_WORKTREE_MISSING_MESSAGE
    : CI_FILES_STALE_MESSAGE;
}
