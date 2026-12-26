import { useEffect, useRef, useState } from "react";

import {
  readImageCount,
  writeImageCount,
} from "@/client/features/work-items/lib/attached-image-count";
import {
  type ImageRefusal,
  readImageFiles,
} from "@/client/features/work-items/lib/image-file";
import { tabStorage } from "@/client/lib/tab-storage";

/** 付けた画像。`url` は、小さく見せるための Blob の URL で、外したときに捨てる。 */
export type AttachedImage = {
  readonly id: string;
  readonly file: File;
  readonly url: string;
};

/** 追加のダイアログの、画像の欄が使う状態と操作。 */
export type AttachedImages = ReturnType<typeof useAttachedImages>;

/**
 * 追加のダイアログに付けた画像を持つ。
 *
 * 画像は、ページを開いている間だけ、メモリに持つ。ダイアログを閉じても残る。下書きの置き場(localStorage)は、大きな画像を置くのに向かないため。
 * 枚数だけを、このタブの sessionStorage に置く。読み込み直して画像が消えたら、`lostCount` で伝える。
 * ファイルは、付けた順に1組ずつ読む。続けて付けても、並びと枚数の判定が崩れないようにするため。
 *
 * @param remembers 枚数を sessionStorage に置くか。用意した入力から開くダイアログは、閉じると画像を捨てるので、置かない。
 * @returns `images` は付けている画像。`refusals` は最後に断った画像で、`refusalRound` は断った回数(同じ文でも読み上げ直すための `key`)。
 *   `lostCount` は、読み込み直して消えた枚数で、伝えることがなければ 0。`buttonRef` は、付けるボタンに付ける ref。
 *   `current` は、描画を待たずに、今の画像を返す。
 *   `attach` は、ファイルを確かめて付ける。`remove` は1枚を外す。`clear` は、画像と文をすべて空にし、読んでいる途中の画像も捨てる。
 *   `forgetCount` は、置いた枚数だけを消す。画像を見せたまま、読み込み直しても「消えた」と言わないようにするときに使う。
 *   `dismissMessages` は、断りと消えたことの文を消す。
 *   `settle` は、読んでいる途中の画像を待ち、付いている画像を返す。待つ間に断った画像があるか、空にされたら undefined。
 *   `refuse` は、サーバーが断った画像を出す。2つ目の引数が真なら、付けるボタンへフォーカスを移す。
 */
export function useAttachedImages(remembers: boolean) {
  const [images, setImages] = useState<readonly AttachedImage[]>([]);
  const [refused, setRefused] = useState<{
    readonly round: number;
    readonly items: readonly ImageRefusal[];
  }>({ round: 0, items: [] });
  const [lostCount, setLostCount] = useState(() =>
    remembers ? readImageCount(tabStorage()) : 0,
  );
  // 保存とファイルの読み出しは描画をまたぐので、今の画像は ref でも持つ。
  const latest = useRef(images);
  const buttonRef = useRef<HTMLButtonElement>(null);
  // 空にした回数。空にする前に読み始めた画像を、空にした後に付けないために見る。
  const cleared = useRef(0);
  // 読んでいる途中で断った回数。
  const refusedReads = useRef(0);
  // 読み終えると解決する約束。続けて付けたファイルは、この後ろにつなぐ。
  const reading = useRef(Promise.resolve());
  const nextId = useRef(0);

  const remember = (count: number) => {
    if (remembers) writeImageCount(tabStorage(), count);
  };

  const update = (next: readonly AttachedImage[]) => {
    latest.current = next;
    setImages(next);
    remember(next.length);
  };

  const showRefusals = (items: readonly ImageRefusal[]) => {
    setRefused((shown) => ({ round: shown.round + 1, items }));
  };

  // 画面から外れたら、URL を捨てる。画像の全体を、メモリに残さないため。
  useEffect(
    () => () => {
      for (const { url } of latest.current) URL.revokeObjectURL(url);
    },
    [],
  );

  const read = async (files: readonly File[], startedAt: number) => {
    const { accepted, refusals } = await readImageFiles(
      files,
      latest.current.length,
    );
    if (cleared.current !== startedAt) return;
    if (accepted.length > 0) {
      setLostCount(0);
      update([
        ...latest.current,
        ...accepted.map((file) => ({
          id: String(nextId.current++),
          file,
          url: URL.createObjectURL(file),
        })),
      ]);
    }
    if (refusals.length > 0) refusedReads.current += 1;
    showRefusals(refusals);
  };

  const attach = (files: readonly File[]) => {
    if (files.length === 0) return;
    const startedAt = cleared.current;
    reading.current = reading.current.then(() => read(files, startedAt));
  };

  const remove = (id: string) => {
    const removed = latest.current.find((image) => image.id === id);
    if (removed === undefined) return;
    URL.revokeObjectURL(removed.url);
    update(latest.current.filter((image) => image !== removed));
    // 空きができると、枚数の断りは、もう当たらない。
    showRefusals([]);
  };

  const dismissMessages = () => {
    showRefusals([]);
    setLostCount(0);
    remember(latest.current.length);
  };

  const clear = () => {
    cleared.current += 1;
    for (const { url } of latest.current) URL.revokeObjectURL(url);
    update([]);
    dismissMessages();
  };

  const settle = async (): Promise<readonly AttachedImage[] | undefined> => {
    const before = [cleared.current, refusedReads.current];
    await reading.current;
    return cleared.current === before[0] && refusedReads.current === before[1]
      ? latest.current
      : undefined;
  };

  return {
    images,
    refusals: refused.items,
    refusalRound: refused.round,
    lostCount,
    buttonRef,
    current: () => latest.current,
    attach,
    remove,
    clear,
    forgetCount: () => remember(0),
    dismissMessages,
    settle,
    refuse: (refusals: readonly ImageRefusal[], movesFocus: boolean) => {
      showRefusals(refusals);
      if (movesFocus) buttonRef.current?.focus();
    },
  };
}
