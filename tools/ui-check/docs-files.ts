/**
 * 文書に残す画像の、ファイルの読み書きと、書き直しの流れ。
 *
 * 何を書くかの判断は `docs-sync.ts` が受け持つ。ここは、判断に要るものを読み、結果を書く。
 */
import { existsSync, readdirSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { formatReport } from "./compare";
import { cropImage, translateMaskSet } from "./crop";
import {
  DOC_IMAGE_EXTENSION,
  type DocImage,
  MAX_TOTAL_BYTES,
  sourceNameOf,
} from "./docs-images";
import type { DocsMode } from "./docs-mode";
import {
  type Candidate,
  judgeDocImages,
  mergeMasks,
  staleNames,
  type Stored,
  toOutcomes,
} from "./docs-sync";
import {
  type Masks,
  MASKS_FILE,
  type MaskSet,
  masksSchema,
  type Rect,
} from "./masks";
import { decodePng, encodePng, type RgbaImage } from "./png";
import { decodeWebp, encodeWebp } from "./webp";

/** 1 回の撮影で集めた、撮った画像の矩形。 */
export type Shot = {
  /** 撮るたびに変わる表示の矩形と、時刻の形の書き方。 */
  readonly masks: MaskSet;
  /** 切り出しに使う要素の矩形。セレクタを鍵にする。 */
  readonly regions: ReadonlyMap<string, Rect>;
};

/**
 * 撮った画像から、残す画像の形の画像を作る。
 *
 * 切り出す指定のある画像は、撮る直前に測った要素の範囲だけを残し、矩形も切り出した画像の座標にする。
 *
 * @param images 残す画像の一式。
 * @param outDir 撮った画像(`<撮影の名前>.png`)がある実行のフォルダ。
 * @param shots 撮影の名前ごとの、集めた矩形。
 * @returns `images` と同じ順の画像。
 */
export async function buildCandidates(
  images: readonly DocImage[],
  outDir: string,
  shots: ReadonlyMap<string, Shot>,
): Promise<Candidate[]> {
  const decoded = new Map<string, RgbaImage>();
  const candidates: Candidate[] = [];
  for (const image of images) {
    const source = sourceNameOf(image);
    const shot = shots.get(source);
    if (shot === undefined) throw new Error(`${source} was not shot`);
    let whole = decoded.get(source);
    if (whole === undefined) {
      whole = decodePng(await Bun.file(join(outDir, `${source}.png`)).bytes());
      decoded.set(source, whole);
    }
    if (image.cropTo === undefined) {
      candidates.push({ name: image.name, image: whole, masks: shot.masks });
      continue;
    }
    const region = shot.regions.get(image.cropTo);
    if (region === undefined) {
      throw new Error(`${source} has no region for ${image.cropTo}`);
    }
    candidates.push({
      name: image.name,
      image: cropImage(whole, region),
      masks: translateMaskSet(shot.masks, region),
    });
  }
  return candidates;
}

function webpPath(dir: string, name: string): string {
  return join(dir, `${name}${DOC_IMAGE_EXTENSION}`);
}

// 置き場にある画像の名前(拡張子なし)。置き場がなければ空。
function listStoredNames(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((file) => file.endsWith(DOC_IMAGE_EXTENSION))
    .map((file) => file.slice(0, -DOC_IMAGE_EXTENSION.length))
    .sort();
}

async function readStoredMasks(dir: string): Promise<Masks> {
  const path = join(dir, MASKS_FILE);
  const file = Bun.file(path);
  if (!(await file.exists())) return {};
  try {
    return masksSchema.parse(await file.json());
  } catch (error) {
    throw new Error(`Cannot read ${path}`, { cause: error });
  }
}

async function readStoredImages(
  dir: string,
  names: readonly string[],
  masks: Masks,
): Promise<Map<string, Stored>> {
  const stored = new Map<string, Stored>();
  for (const name of names) {
    const file = Bun.file(webpPath(dir, name));
    if (!(await file.exists())) continue;
    try {
      stored.set(name, {
        image: await decodeWebp(await file.bytes()),
        masks: masks[name] ?? { rects: [] },
      });
    } catch (error) {
      throw new Error(`Cannot read ${webpPath(dir, name)}`, { cause: error });
    }
  }
  return stored;
}

// 矩形のファイルの中身。整形の道具が書き換えない形にする。
function serializeMasks(masks: Masks): string {
  return `${JSON.stringify(masks, null, 2)}\n`;
}

function formatKiB(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KiB`;
}

/** 残す画像を比べて書き直した(または調べた)結果。 */
export type SyncResult = {
  /** 出力する一覧。 */
  readonly report: string;
  /** 調べるだけのときは、すべて最新なら true。書き直したときは、いつも true。 */
  readonly ok: boolean;
};

/** `syncDocImages` に渡すもの。 */
export type SyncOptions = {
  readonly mode: DocsMode;
  /** 残す画像の置き場の絶対パス。 */
  readonly docsDir: string;
  /** 一覧の見出しに出す、置き場の名前。 */
  readonly label: string;
  /** 差分の画像を書くフォルダ。 */
  readonly diffDir: string;
  readonly candidates: readonly Candidate[];
};

/**
 * 撮り直した画像を、残してある画像と比べ、モードに応じて書き直す。
 *
 * `update` は、なかった画像と変わった画像だけを書く。
 * 変わっていない画像のファイルと矩形は、1 バイトも触らない。
 * 日付や経った時間は撮るたびに変わるので、触ると、同じ画面の新しいファイルが、履歴に積み重なるため。
 * 一式にないファイルと矩形は消す。
 * `check` は、何も書かず、なかった画像と変わった画像を一覧にする。
 *
 * @param options モード、置き場、撮り直した画像。
 * @returns 出力する一覧と、すべて最新だったか。
 */
export async function syncDocImages(options: SyncOptions): Promise<SyncResult> {
  const { mode, docsDir, label, diffDir, candidates } = options;
  const names = candidates.map((candidate) => candidate.name);
  const existing = listStoredNames(docsDir);
  const keptMasks = await readStoredMasks(docsDir);
  const judgements = judgeDocImages(
    candidates,
    await readStoredImages(docsDir, names, keptMasks),
  );
  const stale = staleNames(names, existing);

  if (mode === "check") {
    const diffFiles = new Map<string, string>();
    for (const judgement of judgements) {
      // 画素に違いがなく、書き方だけが違う画像には、差分の画像がない。
      if (judgement.kind !== "changed") continue;
      if (
        judgement.comparison.changedPixels === 0 &&
        judgement.shapes !== null
      ) {
        continue;
      }
      const file = join(diffDir, `${judgement.name}.png`);
      await Bun.write(file, encodePng(judgement.comparison.diff));
      diffFiles.set(judgement.name, file);
    }
    const lines = [formatReport(toOutcomes(judgements, diffFiles), label)];
    if (stale.length > 0) {
      lines.push(
        `Not in the set (${stale.length}):`,
        ...stale.map((name) => `  ${name}`),
      );
    }
    const ok = judgements.every((judgement) => judgement.kind === "same");
    if (!ok) lines.push("Run `bun ui-check --update-docs` to refresh them");
    return { report: lines.join("\n"), ok };
  }

  await mkdir(docsDir, { recursive: true });
  const lines: string[] = [];
  const written = new Map<string, MaskSet>();
  for (const judgement of judgements) {
    if (judgement.kind === "same") {
      lines.push(`  kept     ${judgement.name}`);
      continue;
    }
    const { candidate } = judgement;
    const bytes = await encodeWebp(candidate.image);
    await Bun.write(webpPath(docsDir, candidate.name), bytes);
    written.set(candidate.name, candidate.masks);
    lines.push(
      `  written  ${candidate.name}  (${judgement.kind === "missing" ? "new" : "changed"}, ${formatKiB(bytes.length)})`,
    );
  }
  for (const name of stale) {
    await rm(webpPath(docsDir, name));
    lines.push(`  removed  ${name}`);
  }
  const masks = serializeMasks(mergeMasks(names, keptMasks, written));
  const masksFile = Bun.file(join(docsDir, MASKS_FILE));
  if (!(await masksFile.exists()) || (await masksFile.text()) !== masks) {
    await Bun.write(masksFile, masks);
  }
  const total = names.reduce(
    (sum, name) => sum + Bun.file(webpPath(docsDir, name)).size,
    0,
  );
  const capNote = total > MAX_TOTAL_BYTES ? " (over the cap)" : "";
  return {
    report: [
      `Kept images in ${label}:`,
      ...lines,
      `Total: ${names.length} images, ${formatKiB(total)} of ${formatKiB(MAX_TOTAL_BYTES)}${capNote}`,
    ].join("\n"),
    ok: true,
  };
}
