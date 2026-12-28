import type { AddWorkItem } from "@/server/application/add-work-item";
import type { Result } from "@/server/domain/validation";
import {
  readWorkItemImages,
  type WorkItemImageError,
} from "@/server/domain/work-item-image";

type Input = Omit<Parameters<AddWorkItem>[0], "images">;

type FieldErrorOf = Extract<
  ReturnType<AddWorkItem>,
  { readonly ok: false }
>["errors"][number];

/** 画像を付けて、タスクを追加する。`images` は、画像の中身で、並びは付ける順。 */
export type AddWorkItemWithImages = (
  input: Input,
  images: readonly Uint8Array[],
  entry: Parameters<AddWorkItem>[1],
) => Result<{ readonly id: string }, FieldErrorOf | WorkItemImageError>;

/**
 * 画像を付けて、タスクを追加するユースケースを作る。
 *
 * 画像を先に確かめ、付けられない画像が1枚でもあれば、タスクも足さずに断る。欠けた画像に気づかないまま、タスクが進まないようにするため。
 *
 * @param deps タスクを追加するユースケース。
 * @returns 画像もタスクの値も決まりに合えば、一緒に保存して ID を返す。合わなければ理由を返す関数。
 */
export function createAddWorkItemWithImages(deps: {
  readonly add: AddWorkItem;
}): AddWorkItemWithImages {
  return (input, images, entry) => {
    const read = readWorkItemImages(images);
    return read.ok ? deps.add({ ...input, images: read.value }, entry) : read;
  };
}
