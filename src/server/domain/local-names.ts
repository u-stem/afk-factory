import { decodedText } from "@/server/domain/post-markdown-scan";

/** この Mac の、GitHub に書く文に出さない場所の名前。 */
export type LocalNames = {
  /**
   * ホームのフォルダ、ファクトリーのデータのフォルダなどの、絶対パスと、書き換える先の名前。
   * 空のパスは、何にも当たらない。
   */
  readonly folders: readonly {
    readonly path: string;
    readonly placeholder: string;
  }[];
  /** OS のユーザー名。 */
  readonly userName: string;
};

/** ホームのフォルダを書き換える先。シェルの `~` と同じである。 */
export const HOME_PLACEHOLDER = "~";

/** ファクトリーのデータのフォルダを書き換える先。ホームの下にあるので、ホームより先に書き換える。 */
export const DATA_PLACEHOLDER = "AFK_FACTORY_DATA";

/** エージェントのログインのフォルダを書き換える先。データのフォルダの外にあることがある。 */
export const LOGIN_PLACEHOLDER = "AFK_FACTORY_LOGIN";

/** ファクトリー自身のソースのフォルダを書き換える先。 */
export const SOURCE_PLACEHOLDER = "AFK_FACTORY_SOURCE";

/**
 * 実行している Mac の場所から、GitHub に書く文で書き換える名前を組む。
 *
 * 長いパスから先に当たる。同じパスが2つあるときだけ、先に並べたものの名前になる。
 * データのフォルダの下にあるものは、データのフォルダの名前になる。ホームは、一番短いので、最後に当たる。
 *
 * @param places 書き換える場所。`data` はデータのフォルダ、`login` はエージェントのログインのフォルダ(データのフォルダの外にあることがある)、`source` はファクトリー自身のソース、`home` はホーム。
 * @param userName OS のユーザー名。分からなければ空文字で、名前の確かめを掛けない。
 * @returns 書き換える4つの場所と、ユーザー名を持つ、この Mac の名前。
 */
export function localNamesOf(
  places: {
    readonly data: string;
    readonly login: string;
    readonly source: string;
    readonly home: string;
  },
  userName: string,
): LocalNames {
  return {
    folders: [
      { path: places.data, placeholder: DATA_PLACEHOLDER },
      { path: places.login, placeholder: LOGIN_PLACEHOLDER },
      { path: places.source, placeholder: SOURCE_PLACEHOLDER },
      { path: places.home, placeholder: HOME_PLACEHOLDER },
    ],
    userName,
  };
}

/** 文の中の、書き換える範囲。`end` は、範囲の後ろ。 */
export type FolderMatch = {
  readonly start: number;
  readonly end: number;
  readonly placeholder: string;
};

// 正規表現の中で、文字どおりに使う。
function escapeRegExp(text: string): string {
  return text.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// 末尾のスラッシュを除いたパス。空のパスは空のまま。
function trimmed(path: string): string {
  return path.replace(/[/\\]+$/, "");
}

/**
 * 文の中の、この Mac のフォルダのパスを探して、書き換える範囲と先の名前を返す。
 *
 * パスは大文字と小文字を区別せずに探す。長いパスを先に当てる。データのフォルダがホームの下にあっても、データのフォルダの名前になる。
 * 当てるのは、パスの後に、英数字、`_`、`-`、`.` と英数字が続かないときだけである。文末の `.` は、パスの続きではない。
 * `/Users/alice2` は、別の名前なので、当てない。残った名前は、`revealsLocalName` が見つけて、止める。
 * 書き換えた先の名前は、ほかのフォルダのパスに当たらない名前にする。
 *
 * @param text 探す文。
 * @param names この Mac の名前。
 * @returns 書き換える範囲。前から後ろの順で、重ならない。
 */
export function localFolderMatches(
  text: string,
  names: LocalNames,
): readonly FolderMatch[] {
  const folders = names.folders
    .map((folder) => ({ ...folder, path: trimmed(folder.path).toLowerCase() }))
    .filter((folder) => folder.path !== "")
    .toSorted((a, b) => b.path.length - a.path.length);
  if (folders.length === 0) return [];
  const pattern = new RegExp(
    `(?:${folders.map((folder) => escapeRegExp(folder.path)).join("|")})(?![A-Za-z0-9_-]|\\.[A-Za-z0-9])`,
    "gi",
  );
  return [...text.matchAll(pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    // 同じパスを2つ挙げたときは、先に挙げたものの名前になる。
    placeholder: folders.reduceRight(
      (chosen, folder) =>
        folder.path === match[0].toLowerCase() ? folder.placeholder : chosen,
      match[0],
    ),
  }));
}

/**
 * 文の中の、この Mac のフォルダのパスを、短い名前に書き換える。
 *
 * Markdown として読まずに、文字のまま書き換える。ファイルのパスのような、1つの値に使う。
 * 当てる規則は `localFolderMatches` と同じである。
 *
 * @param text 書き換える文。
 * @param names この Mac の名前。
 */
export function replaceLocalFolders(text: string, names: LocalNames): string {
  const matches = localFolderMatches(text, names);
  let at = 0;
  let out = "";
  for (const match of matches) {
    out += text.slice(at, match.start) + match.placeholder;
    at = match.end;
  }
  return out + text.slice(at);
}

// `%2F` のようなパーセントの符号を、文字に戻す。戻せない並びは、そのまま残す。
function decodePercent(text: string): string {
  return text.replaceAll(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
    try {
      return decodeURIComponent(run);
    } catch {
      return run;
    }
  });
}

// 書き方を変えた同じ文字を、重ねて戻す回数の上限。`%252F` のような、二重の符号まで読む。
const DECODE_ROUNDS = 3;

// 強調の記号、バッククォート、取り消し線の記号、HTML のタグ。描画した後は、文字に見えない。
const MARKUP = /<\/?[A-Za-z][^<>\n]*>|[*_`~]/g;

// 文字参照とバックスラッシュを、文字に戻す。
function unescaped(text: string): string {
  return decodedText(text, { start: 0, end: text.length });
}

// 文を、GitHub が描画した後と同じ文字に近づける、読み方の一覧。
// 元の文、パーセントの符号と、バックスラッシュと、文字参照(`&#47;`)を戻した文、それぞれから、強調の記号とタグを除いた文。
function readings(text: string): readonly string[] {
  const forms = [text];
  let current = text;
  for (let round = 0; round < DECODE_ROUNDS; round += 1) {
    const next = unescaped(decodePercent(current));
    if (next === current) break;
    forms.push(next);
    current = next;
  }
  return [...forms, ...forms.map((form) => form.replaceAll(MARKUP, ""))];
}

/**
 * 文に、この Mac のホームのフォルダ、データのフォルダ、OS のユーザー名のパスの一部があるかを答える。
 *
 * パスは大文字と小文字を区別せずに探す。ユーザー名は、パスの部分(`/` か `\` に挟まれた語)としてだけ探す。
 * ほかの語の中の同じ綴りは、当てない。
 * 書き方を変えて隠したパスも見つける。パーセントの符号(`%2FUsers%2F…`)、バックスラッシュ(`\/Users\/…`)、文字参照(`&#47;Users…`)を戻した文と、強調の記号とタグを除いた文でも探す。
 * 空のパスと空のユーザー名は、何にも当たらない。
 *
 * @param text 確かめる文。
 * @param names この Mac の名前。
 */
export function revealsLocalName(text: string, names: LocalNames): boolean {
  const paths = names.folders
    .map((folder) => trimmed(folder.path).toLowerCase())
    .filter((path) => path !== "");
  const user =
    names.userName === ""
      ? null
      : new RegExp(
          `(?:^|[/\\\\])${escapeRegExp(names.userName)}(?:[/\\\\]|$)`,
          "i",
        );
  return readings(text).some(
    (form) =>
      paths.some((path) => form.toLowerCase().includes(path)) ||
      user?.test(form) === true,
  );
}
