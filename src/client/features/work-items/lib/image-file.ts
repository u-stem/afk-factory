import type { WorkItemDetail } from "@/client/features/work-items/api/work-items-api";

type ImageMediaType = WorkItemDetail["images"][number]["mediaType"];

// 付けられる形式と、画面での呼び名。並びは、文に並べる順である。
// サーバーの形式が増えると、キーが足りなくなり、型検査が落ちる。
const MEDIA_TYPE_NAMES = {
  "image/png": "PNG",
  "image/jpeg": "JPEG",
  "image/gif": "GIF",
  "image/webp": "WebP",
} as const satisfies Readonly<Record<ImageMediaType, string>>;

const MEDIA_TYPE_LIST = Object.values(MEDIA_TYPE_NAMES).join("、");

/** ファイルを選ぶ欄の `accept`。選べるファイルを絞る案内で、落としたものと貼り付けたものには効かない。 */
export const IMAGE_ACCEPT = Object.keys(MEDIA_TYPE_NAMES).join(",");

/**
 * 1つの作業項目に付けられる枚数と、1枚の大きさ(バイト)の上限。
 *
 * サーバーの `WORK_ITEM_IMAGE_LIMITS` の写しである。同じ値であることは、テストが確かめる。
 */
export const IMAGE_LIMITS = { count: 5, bytes: 5 * 1024 * 1024 } as const;

// 上限の大きさを、画面に出す文字にする。
function megabytes(bytes: number): string {
  return `${bytes / (1024 * 1024)} MB`;
}

/** 画像を付けるボタンに添える文。 */
export const IMAGE_FIELD_NOTE = `貼り付けるか、ここに落としても付けられます。${MEDIA_TYPE_LIST} を${IMAGE_LIMITS.count}枚まで、1枚 ${megabytes(IMAGE_LIMITS.bytes)} まで。`;

/** 画像を付けられない理由。コードと `max` は、サーバーの画像の誤りと同じである。 */
type ImageRefusalReason =
  | { readonly code: "unsupported_type" }
  /** `max` は、1枚の大きさの上限(バイト)。 */
  | { readonly code: "too_large"; readonly max: number }
  /** `max` は、枚数の上限。 */
  | { readonly code: "too_many"; readonly max: number };

/** 付けられなかった画像の、ファイルの名前と理由。 */
export type ImageRefusal = {
  readonly name: string;
  readonly reason: ImageRefusalReason;
};

// 名前を省かずに出す長さと、省くときに残す前と後ろの長さ。後ろは、拡張子が残る長さにする。
const NAME_MAX = 24;
const NAME_HEAD = 12;
const NAME_TAIL = 11;

// 長い名前は、途中を省く。似た名前を見分ける後ろの部分と、拡張子を残すため。
function shortName(name: string): string {
  const letters = Array.from(name);
  return letters.length <= NAME_MAX
    ? name
    : `${letters.slice(0, NAME_HEAD).join("")}…${letters.slice(-NAME_TAIL).join("")}`;
}

function refusalReasonText(reason: ImageRefusalReason): string {
  switch (reason.code) {
    case "unsupported_type":
      return `${MEDIA_TYPE_LIST} のどれでもないため`;
    case "too_large":
      return `${megabytes(reason.max)} を超えているため`;
    case "too_many":
      return `${reason.max}枚を超えるため`;
  }
}

/**
 * 付けられなかった画像を伝える1行。
 *
 * @param refusal 画像の名前と理由。長い名前は、途中を省いて出す。
 */
export function imageRefusalText({ name, reason }: ImageRefusal): string {
  return `${shortName(name)}: ${refusalReasonText(reason)}、付けられません。`;
}

/**
 * ページを読み込み直して、付けていた画像が消えたことを伝える文。
 *
 * @param count 消えた枚数。
 */
export function lostImagesText(count: number): string {
  return `付けていた画像${count}枚は、ページを読み込み直したため消えました。もう一度付けてください。`;
}

// 形式を決めるのに読む、先頭の長さ(バイト)。
const HEAD_BYTES = 12;

/**
 * 中身の先頭のバイトから、画像の形式を決める。
 *
 * サーバーの `imageMediaTypeOf` の写しである。拡張子とブラウザの言う形式で決めると、サーバーの答えとずれるため、同じ見分け方にする。
 * 同じ答えになることは、テストが確かめる。
 *
 * @param head 中身の先頭。12バイトあれば足りる。
 * @returns 形式。付けられる形式でなければ undefined。
 */
export function imageMediaTypeOf(head: Uint8Array): ImageMediaType | undefined {
  // 1バイトを1文字にして、文字列として比べる。
  const text = String.fromCharCode(...head.subarray(0, HEAD_BYTES));
  if (text.startsWith("\x89PNG\r\n\x1a\n")) return "image/png";
  if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (/^GIF8[79]a/.test(text)) return "image/gif";
  return text.startsWith("RIFF") && text.startsWith("WEBP", 8)
    ? "image/webp"
    : undefined;
}

async function readImageFile(
  file: File,
  hasRoom: boolean,
): Promise<File | ImageRefusalReason> {
  try {
    const head = new Uint8Array(await file.slice(0, HEAD_BYTES).arrayBuffer());
    const type = imageMediaTypeOf(head);
    if (type === undefined) return { code: "unsupported_type" };
    if (file.size > IMAGE_LIMITS.bytes) {
      return { code: "too_large", max: IMAGE_LIMITS.bytes };
    }
    if (!hasRoom) return { code: "too_many", max: IMAGE_LIMITS.count };
    return new File([await file.arrayBuffer()], file.name, { type });
  } catch {
    // フォルダと、読む前に消えたファイルは、画像として読めない。
    return { code: "unsupported_type" };
  }
}

/**
 * 付けようとしたファイルを読み、付けられるものと、付けられないものに分ける。
 *
 * 付けられるものは、中身をメモリに写す。足すまでの間に、元のファイルが消えても、変わっても、付けたときの画像を送るため。
 *
 * @param files 付けようとしたファイル。並びは、付ける順。
 * @param attached すでに付いている枚数。
 * @returns `accepted` は、中身と形式を確かめた画像。`refusals` は、付けられないファイルごとの理由。どちらも、渡した順。
 */
export async function readImageFiles(
  files: readonly File[],
  attached: number,
): Promise<{
  readonly accepted: readonly File[];
  readonly refusals: readonly ImageRefusal[];
}> {
  const accepted: File[] = [];
  const refusals: ImageRefusal[] = [];
  for (const file of files) {
    const read = await readImageFile(
      file,
      attached + accepted.length < IMAGE_LIMITS.count,
    );
    if (read instanceof File) accepted.push(read);
    else refusals.push({ name: file.name, reason: read });
  }
  return { accepted, refusals };
}

/**
 * 貼り付けた中身のうち、画像として受けるファイルを選ぶ。
 *
 * 表や文書のアプリは、文と一緒に、その見た目の画像を渡す。文があれば、文の貼り付けとして、何も受けない。
 * ファイルを写したときは、文としてファイルの名前が付くことがあるので、文がファイルの名前だけなら、受ける。
 *
 * @param text 貼り付けた文(`text/plain`)。なければ空の文字列。
 * @param files 貼り付けたファイル。
 * @returns 受けるファイル。文の貼り付けに任せるなら、空。
 */
export function pastedFiles(
  text: string,
  files: readonly File[],
): readonly File[] {
  const names = new Set(files.map(({ name }) => name.normalize()));
  const onlyNames = text
    .split(/\r\n|\r|\n/)
    .filter((line) => line.trim() !== "")
    .every((line) =>
      names.has(line.slice(line.lastIndexOf("/") + 1).normalize()),
    );
  return onlyNames ? files : [];
}
