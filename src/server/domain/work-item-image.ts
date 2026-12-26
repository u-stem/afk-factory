import { isOneOf } from "@/server/domain/is-one-of";

/**
 * 作業項目に付けられる画像の形式。Claude が読める画像の形式と同じである。
 *
 * 見直す時期: Claude が読める形式が変わったとき。
 * 確認方法: Claude の公式文書の「Vision」の「Supported formats」を読む。
 */
const IMAGE_MEDIA_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
] as const;

export type ImageMediaType = (typeof IMAGE_MEDIA_TYPES)[number];

/** 値が、付けられる画像の形式かを答える。 */
export function isImageMediaType(value: unknown): value is ImageMediaType {
  return isOneOf(IMAGE_MEDIA_TYPES, value);
}

/** 実行のフォルダに書き出す画像の、形式ごとの拡張子。 */
export const RUN_IMAGE_EXTENSIONS = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
} as const satisfies Record<ImageMediaType, string>;

/**
 * 実行のフォルダに書き出す画像の、ファイルの名前を返す。
 *
 * @param number 画像の番号。1 から振る。
 * @param mediaType 画像の形式。
 */
export function runImageFileName(
  number: number,
  mediaType: ImageMediaType,
): string {
  return `image-${number}.${RUN_IMAGE_EXTENSIONS[mediaType]}`;
}

/**
 * 1つの作業項目に付けられる枚数と、1枚の大きさ(バイト)の上限。
 *
 * 値の根拠は docs/factory/limits.md の「作業項目の画像の上限」にある。
 */
export const WORK_ITEM_IMAGE_LIMITS = {
  count: 5,
  bytes: 5 * 1024 * 1024,
} as const;

/**
 * Issue の画像を取り込めなかった理由。
 *
 * - `not_attachment`: GitHub に添付された画像でない
 * - `unsupported_type`: 付けられる形式でない
 * - `too_large`: 1枚の大きさの上限を超える
 * - `too_many`: 枚数の上限を超える
 * - `fetch_failed`: 取得に失敗したか、時間がかかりすぎた
 * - `not_rendered`: 本文に書かれているが、GitHub が描いた本文を読めなかった
 */
const IMAGE_FAILURE_REASONS = [
  "not_attachment",
  "unsupported_type",
  "too_large",
  "too_many",
  "fetch_failed",
  "not_rendered",
] as const;

export type ImageFailureReason = (typeof IMAGE_FAILURE_REASONS)[number];

/** 値が、画像を取り込めなかった理由かを答える。 */
export function isImageFailureReason(
  value: unknown,
): value is ImageFailureReason {
  return isOneOf(IMAGE_FAILURE_REASONS, value);
}

/** 決まりに合うと確かめた画像の中身。`readWorkItemImages` が作る。 */
export type WorkItemImageContent = {
  /** 中身の先頭のバイトから決めた形式。 */
  readonly mediaType: ImageMediaType;
  readonly data: Uint8Array;
};

/** 保存した画像の、中身と出どころ。 */
export type StoredWorkItemImage = WorkItemImageContent & {
  /** Issue の画像の住所。画面から付けた画像は null。 */
  readonly sourceUrl: string | null;
};

/** 新しく保存する画像。並び順は、渡した配列の順である。 */
export type NewWorkItemImage = WorkItemImageContent & {
  readonly id: string;
  readonly createdAt: Date;
  /** Issue の画像の住所。問い合わせの部分は除いてある。画面から付けた画像にはない。 */
  readonly sourceUrl?: string | undefined;
};

/** 保存した画像の、中身を除いた値。 */
export type WorkItemImageSummary = {
  readonly id: string;
  readonly mediaType: ImageMediaType;
  readonly byteSize: number;
};

/** 取り込めなかった画像の、理由ごとの枚数。 */
export type WorkItemImageFailure = {
  readonly reason: ImageFailureReason;
  readonly count: number;
};

/** 画像を付けられない理由。`index` は、送った順の 0 からの番号。API の 400 の本文に、そのまま載る。 */
export type WorkItemImageError = {
  readonly field: "images";
  readonly index: number;
} & (
  | { readonly code: "unsupported_type" }
  /** `max` は、1枚の大きさの上限(バイト)。 */
  | { readonly code: "too_large"; readonly max: number }
  /** `max` は、枚数の上限。 */
  | { readonly code: "too_many"; readonly max: number }
);

function hasBytes(
  data: Uint8Array,
  offset: number,
  expected: readonly number[],
): boolean {
  return expected.every((byte, index) => data[offset + index] === byte);
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG = [0xff, 0xd8, 0xff];
// "GIF87a" と "GIF89a"。
const GIF_87 = [0x47, 0x49, 0x46, 0x38, 0x37, 0x61];
const GIF_89 = [0x47, 0x49, 0x46, 0x38, 0x39, 0x61];
// WebP は、"RIFF"、大きさの4バイト、"WEBP" の順に始まる。"RIFF" だけでは、AVI や WAV と見分けられない。
const RIFF = [0x52, 0x49, 0x46, 0x46];
const WEBP = [0x57, 0x45, 0x42, 0x50];

/**
 * 中身の先頭のバイトから、画像の形式を決める。
 *
 * ファイルの名前と、送る側が名乗った形式は使わない。どちらも中身と違いうるため。
 *
 * @param data 画像の中身。
 * @returns 形式。付けられる形式でなければ undefined。
 */
export function imageMediaTypeOf(data: Uint8Array): ImageMediaType | undefined {
  if (hasBytes(data, 0, PNG)) return "image/png";
  if (hasBytes(data, 0, JPEG)) return "image/jpeg";
  if (hasBytes(data, 0, GIF_87) || hasBytes(data, 0, GIF_89)) {
    return "image/gif";
  }
  return hasBytes(data, 0, RIFF) && hasBytes(data, 8, WEBP)
    ? "image/webp"
    : undefined;
}

function readImage(
  data: Uint8Array,
  index: number,
): WorkItemImageContent | WorkItemImageError {
  const mediaType = imageMediaTypeOf(data);
  if (mediaType === undefined) {
    return { field: "images", index, code: "unsupported_type" };
  }
  const { bytes, count } = WORK_ITEM_IMAGE_LIMITS;
  if (data.byteLength > bytes) {
    return { field: "images", index, code: "too_large", max: bytes };
  }
  return index < count
    ? { mediaType, data }
    : { field: "images", index, code: "too_many", max: count };
}

/**
 * 画像が、形式、大きさ、枚数の決まりに合うかを確かめる。
 *
 * @param images 画像の中身。並びは、付ける順。
 * @returns すべて合えば、形式を付けた画像。合わないものがあれば、画像ごとに1つの理由。
 */
export function readWorkItemImages(
  images: readonly Uint8Array[],
):
  | { readonly ok: true; readonly value: readonly WorkItemImageContent[] }
  | { readonly ok: false; readonly errors: readonly WorkItemImageError[] } {
  const value: WorkItemImageContent[] = [];
  const errors: WorkItemImageError[] = [];
  images.forEach((data, index) => {
    const read = readImage(data, index);
    if ("code" in read) errors.push(read);
    else value.push(read);
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value };
}
