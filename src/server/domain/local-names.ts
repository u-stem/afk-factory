import { decodedText } from "@/server/domain/post-markdown-scan";

/** この Mac の、GitHub に書く文に出さない、場所と人とコンピューターの名前。 */
export type LocalNames = {
  /**
   * ホームのフォルダ、ファクトリーのデータのフォルダなどの、絶対パスと、書き換える先の名前。
   * 空のパスは、何にも当たらない。
   */
  readonly folders: readonly {
    readonly path: string;
    readonly placeholder: string;
  }[];
  /** 利用者の本名とコンピューターの名前と、書き換える先の名前。パスとは、当てる規則が違う(`namePattern`)。 */
  readonly people: readonly {
    readonly name: string;
    readonly placeholder: string;
  }[];
  /** OS のユーザー名。 */
  readonly userName: string;
};

/** ホームのフォルダを書き換える先。シェルの `~` と同じである。 */
export const HOME_PLACEHOLDER = "~";

/** ファクトリーのデータのフォルダを書き換える先。ホームの下にあるので、ホームより先に書き換える。 */
export const DATA_PLACEHOLDER = "AFKTORY_DATA";

/** エージェントのログインのフォルダを書き換える先。データのフォルダの外にあることがある。 */
export const LOGIN_PLACEHOLDER = "AFKTORY_LOGIN";

/** ファクトリー自身のソースのフォルダを書き換える先。 */
export const SOURCE_PLACEHOLDER = "AFKTORY_SOURCE";

/** 利用者の本名を書き換える先。 */
export const PERSON_PLACEHOLDER = "AFKTORY_USER_NAME";

/** コンピューターの名前を書き換える先。 */
export const COMPUTER_PLACEHOLDER = "AFKTORY_COMPUTER";

// 機種の名前だけの、コンピューターの名前。だれのものかが分からないうえ、ふつうの文にも現れる。
const MODEL_ONLY =
  /^(?:mac ?book(?: (?:air|neo|pro))?|i?mac(?: (?:mini|pro|studio))?)(?: \(?\d+\)?)?(?:\.local)?$/i;

// 英数字と記号だけの名前か。`’` は、macOS がコンピューターの名前に使うので、ほかの字に数えない。
function isLatin(name: string): boolean {
  return /^[\x20-\x7e’]*$/.test(name);
}

// 短い名前は、ほかの語と見分けられない。
const SHORTEST_LATIN_NAME = 5;
const SHORTEST_OTHER_NAME = 3;

// 書き換えてよい名前か。英数字の1語だけの名前は、ふつうの語と見分けられない(`Mark` など)ので、書き換えない。
function isTellingName(name: string): boolean {
  if (MODEL_ONLY.test(name.replaceAll("-", " "))) return false;
  return isLatin(name)
    ? name.length >= SHORTEST_LATIN_NAME &&
        /[A-Za-z0-9][ .-]+[A-Za-z0-9]/.test(name)
    : name.replaceAll(/\s/g, "").length >= SHORTEST_OTHER_NAME;
}

// コンピューターの名前と、その最初の `.` の前。ネットワークの名前が付いた名前は、付けずに書くこともあるため。
function computerNames(name: string): readonly string[] {
  return [...new Set([name, name.replace(/\..*$/, "")])];
}

/**
 * 実行している Mac の場所から、GitHub に書く文で書き換える名前を組む。
 *
 * 長いパスから先に当たる。同じパスが2つあるときだけ、先に並べたものの名前になる。
 * データのフォルダの下にあるものは、データのフォルダの名前になる。ホームは、一番短いので、最後に当たる。
 *
 * @param places 書き換える場所。`data` はデータのフォルダ、`login` はエージェントのログインのフォルダ(データのフォルダの外にあることがある)、`source` はファクトリー自身のソース、`home` はホーム。
 * @param userName OS のユーザー名。分からなければ空文字で、名前の確かめを掛けない。
 * @param machine `person` は利用者の本名、`computers` はコンピューターの名前。分からなければ空にする。
 *   ほかの語と見分けられない名前(英数字の1語だけ、機種の名前だけ、短い名前)は、使わない(`isTellingName`)。
 *   `.` を含むコンピューターの名前は、最初の `.` の前だけも使う。
 * @returns 書き換える場所と名前と、ユーザー名を持つ、この Mac の名前。
 */
export function localNamesOf(
  places: {
    readonly data: string;
    readonly login: string;
    readonly source: string;
    readonly home: string;
  },
  userName: string,
  machine: {
    readonly person: string;
    readonly computers: readonly string[];
  },
): LocalNames {
  return {
    folders: [
      { path: places.data, placeholder: DATA_PLACEHOLDER },
      { path: places.login, placeholder: LOGIN_PLACEHOLDER },
      { path: places.source, placeholder: SOURCE_PLACEHOLDER },
      { path: places.home, placeholder: HOME_PLACEHOLDER },
    ],
    people: [
      { name: machine.person, placeholder: PERSON_PLACEHOLDER },
      ...machine.computers.flatMap(computerNames).map((name) => ({
        name,
        placeholder: COMPUTER_PLACEHOLDER,
      })),
    ]
      // 改行しない空白なども、ふつうの空白と同じに読む。
      .map((entry) => ({ ...entry, name: entry.name.replaceAll(/\s/g, " ") }))
      .filter(({ name }) => isTellingName(name)),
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

// 1つの名前を探す正規表現の部品。
// 空白は、改行と全角の空白も同じとみなす。描画すると、どれも名前として読めるため。
// 英数字でない名前は、姓と名の間の空白の有無が書き方で変わるので、どの文字の間でも空白を許す。
function nameSource(name: string): string {
  const parts = isLatin(name)
    ? name.split(/\s+/)
    : Array.from(name.replaceAll(/\s/g, ""));
  return parts
    .map((part) => escapeRegExp(part).replaceAll(/['’]/g, "['’]"))
    .join(isLatin(name) ? "\\s+" : "\\s*");
}

// 本名とコンピューターの名前を探す正規表現。名前ごとに、囲みを1つ持つ。名前がなければ undefined。
// 前後に英数字が続くものは、別の語なので当てない。`alices-mac.local` のように、`.` や `-` が続くものは当てる。
// 長い名前を先に当てる。コンピューターの名前は、本名を含むことがあるため。
function namePattern(people: LocalNames["people"]):
  | {
      readonly people: LocalNames["people"];
      readonly pattern: RegExp;
    }
  | undefined {
  if (people.length === 0) return undefined;
  const sorted = people.toSorted((a, b) => b.name.length - a.name.length);
  const sources = sorted.map(({ name }) => `(${nameSource(name)})`);
  return {
    people: sorted,
    pattern: new RegExp(
      `(?<![A-Za-z0-9])(?:${sources.join("|")})(?![A-Za-z0-9])`,
      "gi",
    ),
  };
}

// 文の中の、本名とコンピューターの名前の範囲。
function nameMatches(text: string, names: LocalNames): readonly FolderMatch[] {
  const search = namePattern(names.people);
  if (search === undefined) return [];
  return [...text.matchAll(search.pattern)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    placeholder: search.people.reduce(
      (chosen, { placeholder }, index) =>
        match[index + 1] === undefined ? chosen : placeholder,
      match[0],
    ),
  }));
}

// 末尾のスラッシュを除いたパス。空のパスは空のまま。
function trimmed(path: string): string {
  return path.replace(/[/\\]+$/, "");
}

// 文の中の、この Mac のフォルダのパスの範囲。規則は `localFolderMatches` にある。
function folderMatches(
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
 * 文の中の、この Mac のフォルダのパスと、本名と、コンピューターの名前を探して、書き換える範囲と先の名前を返す。
 *
 * パスは大文字と小文字を区別せずに探す。長いパスを先に当てる。データのフォルダがホームの下にあっても、データのフォルダの名前になる。
 * 当てるのは、パスの後に、英数字、`_`、`-`、`.` と英数字が続かないときだけである。文末の `.` は、パスの続きではない。
 * `/Users/alice2` は、別の名前なので、当てない。残った名前は、`revealsLocalName` が見つけて、止める。
 * 書き換えた先の名前は、ほかのフォルダのパスに当たらない名前にする。
 * 名前は、前後に英数字が続かないときだけ当てる。空白の違いは区別しない。パスの中の名前は、パスとして書き換える。
 *
 * @param text 探す文。
 * @param names この Mac の名前。
 * @returns 書き換える範囲。前から後ろの順で、重ならない。
 */
export function localFolderMatches(
  text: string,
  names: LocalNames,
): readonly FolderMatch[] {
  const folders = folderMatches(text, names);
  const people = nameMatches(text, names).filter(
    ({ start, end }) =>
      !folders.some((folder) => start < folder.end && folder.start < end),
  );
  return [...folders, ...people].toSorted((a, b) => a.start - b.start);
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

// 引用の印と、コードのコメントの印。行の先頭にあると、折り返した名前の間に挟まる。
const LINE_MARKS = /\n[ \t]*(?:(?:>|\/\/+|#+)[ \t]*)+/g;

// 文字参照とバックスラッシュを、文字に戻す。
function unescaped(text: string): string {
  return decodedText(text, { start: 0, end: text.length });
}

// 文を、GitHub が描画した後と同じ文字に近づける、読み方の一覧。
// 元の文、パーセントの符号と、バックスラッシュと、文字参照(`&#47;`)を戻した文、それぞれから、強調の記号とタグと、行の先頭の印を除いた文。
function readings(text: string): readonly string[] {
  const forms = [text];
  let current = text;
  for (let round = 0; round < DECODE_ROUNDS; round += 1) {
    const next = unescaped(decodePercent(current));
    if (next === current) break;
    forms.push(next);
    current = next;
  }
  return [
    ...forms,
    ...forms.map((form) =>
      form.replaceAll(LINE_MARKS, "\n").replaceAll(MARKUP, ""),
    ),
  ];
}

/**
 * 文に、この Mac のホームのフォルダ、データのフォルダ、本名、コンピューターの名前、OS のユーザー名のパスの一部があるかを答える。
 *
 * パスは大文字と小文字を区別せずに探す。ユーザー名は、パスの部分(`/` か `\` に挟まれた語)としてだけ探す。
 * ほかの語の中の同じ綴りは、当てない。
 * 書き方を変えて隠したパスも見つける。パーセントの符号(`%2FUsers%2F…`)、バックスラッシュ(`\/Users\/…`)、文字参照(`&#47;Users…`)を戻した文と、強調の記号とタグと、行の先頭の引用とコメントの印を除いた文でも探す。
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
      user?.test(form) === true ||
      nameMatches(form, names).length > 0,
  );
}
