/**
 * 文書に残す画像を、撮り直した画像と比べて、書くか、そのままにするかを決める。
 *
 * ファイルの読み書きはしない。読み書きは `docs-files.ts` が受け持つ。
 */
import {
  compareImages,
  compareShapes,
  type Comparison,
  type Outcome,
  type ShapeChange,
} from "./compare";
import { allRects, type Masks, type MaskSet, shapesOf } from "./masks";
import type { RgbaImage } from "./png";

/** 今回撮って、残す画像の形にした画像。 */
export type Candidate = {
  readonly name: string;
  readonly image: RgbaImage;
  /** 撮るたびに変わる表示。矩形は、画像の画素の座標で表す。 */
  readonly masks: MaskSet;
};

/** 文書に残してある画像。 */
export type Stored = {
  readonly image: RgbaImage;
  readonly masks: MaskSet;
};

// 書き方の記録がない画像の、一覧に出す書き方。
const NOT_RECORDED = "(not recorded)";

/** 撮り直した画像を、残してある画像と比べた結果。 */
export type Judgement =
  | {
      readonly kind: "missing";
      readonly name: string;
      readonly candidate: Candidate;
    }
  | { readonly kind: "same"; readonly name: string }
  | {
      readonly kind: "changed";
      readonly name: string;
      readonly candidate: Candidate;
      readonly comparison: Comparison;
      readonly stored: RgbaImage;
      /** 時刻の形の書き方が、残してあるものと違うとき、その違い。 */
      readonly shapes: ShapeChange | null;
    };

/**
 * 撮り直した画像を、残してある画像と比べる。
 *
 * 比べない矩形は、今回の矩形と残してある矩形を合わせる。
 * 日付や経った時間が、撮るたびに変わっても、違いに数えないため。
 * 大きさが違えば、矩形の中に収まる違いでも、変わったものとして扱う。
 * 矩形の中の時刻の形は、書き方を比べる。書き方が変わると、矩形に隠れて、画素には現れないため。
 * 残してある書き方の記録がないときは、変わったものとして扱う。撮り直したときに、記録が入る。
 *
 * @param candidates 撮り直した画像。
 * @param stored 残してある画像。名前を鍵にする。
 * @returns `candidates` と同じ順の結果。
 */
export function judgeDocImages(
  candidates: readonly Candidate[],
  stored: ReadonlyMap<string, Stored>,
): Judgement[] {
  return candidates.map((candidate): Judgement => {
    const kept = stored.get(candidate.name);
    if (kept === undefined) {
      return { kind: "missing", name: candidate.name, candidate };
    }
    const comparison = compareImages(candidate.image, kept.image, [
      ...allRects(candidate.masks),
      ...allRects(kept.masks),
    ]);
    const storedShapes = shapesOf(kept.masks);
    const currentShapes = shapesOf(candidate.masks) ?? [];
    const shapes =
      storedShapes === undefined
        ? { baseline: [NOT_RECORDED], current: currentShapes }
        : compareShapes(storedShapes, currentShapes);
    const resized =
      candidate.image.width !== kept.image.width ||
      candidate.image.height !== kept.image.height;
    if (comparison.changedPixels === 0 && !resized && shapes === null) {
      return { kind: "same", name: candidate.name };
    }
    return {
      kind: "changed",
      name: candidate.name,
      candidate,
      comparison,
      stored: kept.image,
      shapes,
    };
  });
}

/**
 * 一式に入っていない、残してあるファイルの名前を返す。
 *
 * @param names 一式の画像の名前。
 * @param existing 置き場にある画像の名前。
 * @returns 一式にない名前。`existing` の順。
 */
export function staleNames(
  names: readonly string[],
  existing: readonly string[],
): string[] {
  const wanted = new Set(names);
  return existing.filter((name) => !wanted.has(name));
}

/**
 * 書いた後の矩形のファイルの中身を作る。
 *
 * 書き直さない画像の矩形と書き方は、残してあるものをそのまま使う。
 * 一式にない名前は入れない。並びは、一式の順にする。
 *
 * @param names 一式の画像の名前。
 * @param kept 残してある矩形と書き方。
 * @param written 今回書く画像の矩形と書き方。
 * @returns 名前ごとの矩形と書き方。
 */
export function mergeMasks(
  names: readonly string[],
  kept: Masks,
  written: ReadonlyMap<string, MaskSet>,
): Masks {
  const merged: Masks = {};
  for (const name of names) {
    const set = written.get(name) ?? kept[name];
    if (set !== undefined) merged[name] = set;
  }
  return merged;
}

/**
 * 比べた結果を、`formatReport` に渡せる形にする。
 *
 * @param judgements `judgeDocImages` の結果。
 * @param diffFiles 変わった画像の、差分の画像のパス。名前を鍵にする。画素に違いのない画像は入らない。
 * @returns 結果と同じ順の一覧。
 */
export function toOutcomes(
  judgements: readonly Judgement[],
  diffFiles: ReadonlyMap<string, string>,
): Outcome[] {
  return judgements.map((judgement): Outcome => {
    if (judgement.kind === "same") return judgement;
    if (judgement.kind === "missing") {
      return { kind: "missing", name: judgement.name };
    }
    const { stored } = judgement;
    const current = judgement.candidate.image;
    const sameSize =
      stored.width === current.width && stored.height === current.height;
    return {
      kind: "changed",
      name: judgement.name,
      ratio: judgement.comparison.ratio,
      // 画素に違いがなく、書き方だけが違う画像には、差分の画像がない。
      diffFile: diffFiles.get(judgement.name) ?? null,
      shapes: judgement.shapes,
      sizes: sameSize
        ? null
        : {
            baseline: { width: stored.width, height: stored.height },
            current: { width: current.width, height: current.height },
          },
    };
  });
}
