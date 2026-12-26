import { RUN_IMAGE_EXTENSIONS } from "@/server/domain/work-item-image";

// GitHub に添付した画像の住所。置き場は3つである。
// 置き場の名前だけの文は、住所と見なさない。置き場について書いた文を、壊さないため。
// 住所の後ろに続く句読点は、住所に含めない。
const ATTACHMENT = String.raw`(?:https?:)?(?:\/\/)?(?<![\w.\-])(?:www\.)?(?:(?:private-user-images|user-images)\.githubusercontent\.com(?::\d{1,5})?\/|github\.com(?::\d{1,5})?\/user-attachments\/assets\/)[\w\-.~:/?#@!$&+,;=%]*[\w\-~/=%#&+]`;

const UUID = String.raw`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`;
// ファイルのパスの文字。半角だけにする。前に続く日本語の文を、パスと取り違えないため。
const PATH_CHARACTER = String.raw`[\w.~%@+\/\-]`;
const PATH_START = `(?<!${PATH_CHARACTER})`;
const PATH_TAIL = String.raw`(?:\/(?:${PATH_CHARACTER}*[\w~\/\-])?)?`;
// 実行の `images/`(`runImagesPath`)を指すパス。絶対でも、作業のフォルダからの相対でもよい。
// `https://` などの住所の途中は、読まない。
const RUN_PATH = String.raw`${PATH_START}(?!\/\/)(?:file:\/\/)?${PATH_CHARACTER}{0,1000}(?<!\w)(?:runs|\.\.)\/${UUID}\/images(?![\w\-])${PATH_TAIL}`;
// 作業のフォルダの隣の `images/` を指す相対のパス。リポジトリのファイルと紛れないよう、ファクトリーが付ける名前だけを読む。
const NEIGHBOUR_PATH = String.raw`${PATH_START}\.\.\/images\/image-\d+\.(?:${Object.values(RUN_IMAGE_EXTENSIONS).join("|")})(?![\w\-])`;

const REFERENCE = `(?:${ATTACHMENT}|${RUN_PATH}|${NEIGHBOUR_PATH})`;

const TITLE = String.raw`(?:"[^"\n]{0,500}"|'[^'\n]{0,500}'|\([^()\n]{0,500}\))`;
const DESTINATION = String.raw`[ \t]*<?${REFERENCE}>?(?:[ \t]+${TITLE})?[ \t]*`;
// リンクの文字と、画像の代わりの文字。角括弧は、1段だけ入れ子にできる。
const LABEL = String.raw`(?:[^\[\]\n]|\[[^\[\]\n]{0,200}\]){0,1000}`;

// 除いた場所の印。文にはない文字で、最後に消す。
const REMOVED = "\u0000";

const ANY = new RegExp(REFERENCE, "i");
const ONLY_ATTACHMENT = new RegExp(`^${ATTACHMENT}$`, "i");
// 参照式のリンクの定義。
const DEFINITION = new RegExp(
  String.raw`^[ \t>]{0,20}\[([^\[\]\n]{1,1000})\]:[ \t]*\n?[ \t]*<?${REFERENCE}>?(?:[ \t]+${TITLE})?[ \t]*$`,
  "gim",
);
const LABEL_USE = new RegExp(
  String.raw`(!?)\[(${LABEL})\](?:\[([^\[\]\n]{0,1000})\])?`,
  "g",
);

// 上から順に置き換える。画像は消し、リンクは文字を残す。
// タグは、画像と動画のものだけを消す。不等号のある文を、タグと取り違えないため。
const REPLACEMENTS: readonly (readonly [RegExp, string])[] = [
  [new RegExp(String.raw`!\[${LABEL}\]\(${DESTINATION}\)`, "gi"), REMOVED],
  [new RegExp(String.raw`\[(${LABEL})\]\(${DESTINATION}\)`, "gi"), "$1"],
  [
    new RegExp(
      String.raw`<a\s[^<>]{0,2000}?${REFERENCE}[^<>]{0,2000}>([\s\S]{0,2000}?)<\/a\s{0,20}>`,
      "gi",
    ),
    "$1",
  ],
  [
    new RegExp(
      String.raw`<(?:img|image|video|audio|source|embed|object|iframe)\b[^<>]{0,2000}?${REFERENCE}[^<>]{0,2000}>`,
      "gi",
    ),
    REMOVED,
  ],
  [new RegExp(`<${REFERENCE}>`, "gi"), REMOVED],
  [
    new RegExp(
      String.raw`(?<!${"`"})(${"`"}{1,3})[ \t]*${REFERENCE}[ \t]*\1(?!${"`"})`,
      "gi",
    ),
    REMOVED,
  ],
  // `(image: 住所)` は、Issue の本文から項目を作るときに、ファクトリーが画像の代わりに置く印である。
  [
    new RegExp(
      String.raw`[(（][ \t]*(?:image:[ \t]*)?${REFERENCE}[ \t]*[)）]`,
      "gi",
    ),
    REMOVED,
  ],
  [new RegExp(REFERENCE, "gi"), REMOVED],
];

// 除いた後に、箇条書きの印や引用の印だけが残った行。
const EMPTY_LINE = /^[\s>]*(?:(?:[-*+]|\d{1,9}[.)])(?:\s+\[[ xX]\])?)?\s*$/;

const labelKey = (label: string) =>
  label.trim().replaceAll(/\s+/g, " ").toLowerCase();

// 参照式のリンクと画像を、定義と一緒に除く。
function withoutDefinitions(text: string): string {
  const labels = new Set<string>();
  const rest = text.replaceAll(DEFINITION, (_, label: string) => {
    labels.add(labelKey(label));
    return REMOVED;
  });
  if (labels.size === 0) return text;
  return rest.replaceAll(
    LABEL_USE,
    (whole, mark: string, shown: string, label: string | undefined) => {
      const key = labelKey(label === undefined || label === "" ? shown : label);
      if (!labels.has(key)) return whole;
      return mark === "!" ? REMOVED : shown;
    },
  );
}

// 印を消し、除いたことで空になった行を消す。
function tidied(line: string): string[] {
  if (!line.includes(REMOVED)) return [line];
  const rest = line
    .replaceAll(` ${REMOVED} `, " ")
    .replaceAll(REMOVED, "")
    .trimEnd();
  return EMPTY_LINE.test(rest) ? [] : [rest];
}

/**
 * 文から、作業項目の画像への参照を除く。公開する文を、GitHub に書く前に通す。
 *
 * 除くのは、GitHub に添付した画像の住所(置き場は3つ)と、実行の `images/` のパスである。
 * Markdown と HTML の画像は消し、リンクは文字だけを残し、地の文とコードに書いた住所とパスは消す。
 * 保存した `source_url` とは比べない。説明に書かれた住所と形が違うことがあり、取り込めなかった画像の住所は残っていないため。
 * 除いたことで空になった行は、消す。参照のない文は、変えない。
 * 除いた前後がつながって、新しい参照になることがあるので、なくなるまで繰り返す。2回通しても、同じ文になる。
 *
 * 人が書いた文には、掛けない。
 *
 * @param text エージェントが書いた文。
 * @returns 参照を除いた文。すべてが参照だったときは、空になる。
 */
export function withoutImageReferences(text: string): string {
  let current = text;
  while (ANY.test(current)) {
    const replaced = REPLACEMENTS.reduce(
      (written, [pattern, to]) => written.replaceAll(pattern, to),
      withoutDefinitions(current),
    );
    current = replaced.split("\n").flatMap(tidied).join("\n");
  }
  return current;
}

/**
 * 行ごとに、作業項目の画像への参照を除く。行の数は変えない。
 *
 * ファクトリーが組み立てた文(PR の記録)に使う。タグとリンクを、行をまたいで読んで、組み立てを壊さないため。
 *
 * @param text ファクトリーが組み立てた、エージェントの文を含む文。
 */
export function withoutImageReferencesByLine(text: string): string {
  return text.split("\n").map(withoutImageReferences).join("\n");
}

/**
 * GitHub に添付した画像の住所か。頼みの文に、そのまま書いてよい形だけを通す。
 *
 * @param url 保存した画像の `source_url`。
 */
export function isAttachmentAddress(url: string): boolean {
  return ONLY_ATTACHMENT.test(url);
}
