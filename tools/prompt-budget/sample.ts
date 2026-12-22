/**
 * 頼みの関数に渡す見本の値。実行ごとに変わるデータの代わりである。
 *
 * 区切りの外に出る値は、`word`、`number`、`date` のどれかで作る。測るときに、この3つを除く(`factoryLength`)。
 */
export type Sample = {
  /** SHA、パス、ブランチの名前、ログイン名など、1行の値。 */
  readonly word: string;
  /** 何行もある文。区切りの中にだけ入れる。頼みの関数が長さで切る上限より、短くする。 */
  readonly body: string;
  /** PR の番号や回数など、数の値。 */
  readonly number: number;
  /** 時刻の値。 */
  readonly date: Date;
};

// ファクトリーが書く文に現れない綴り。英数字だけにする。ログイン名と検証の名前の決まりに合わせるため。
const WORD_STEM = "QZ";

/**
 * 見本を作る。長さだけが違う見本からは、同じ文字数が測れなければならない。
 *
 * @param wordLength `word` の、綴りの後ろに足す長さ。検証の名前の上限(40)に収める。
 * @param bodyLines `body` の行の数。
 * @param number 数の値。ファクトリーが書く数と重ならないように、5桁以上にする。
 */
export function createSample(
  wordLength: number,
  bodyLines: number,
  number: number,
): Sample {
  const word = `${WORD_STEM}${"X".repeat(wordLength)}`;
  return {
    word,
    body: Array.from({ length: bodyLines }, () => word).join("\n"),
    number,
    date: new Date("2026-01-02T03:04:05.678Z"),
  };
}

/** 上限と比べる長さを測る見本。 */
export const STANDARD_SAMPLE: Sample = createSample(10, 3, 7_171_717);

/**
 * 頼みの関数が、上限で切って、切ったと書き添える長さの文を作る。
 *
 * @param sample 見本。
 * @param max 関数が切る上限(文字数)。
 */
export function longerThan(sample: Sample, max: number): string {
  return sample.word.repeat(Math.ceil(max / sample.word.length) + 1);
}

/**
 * 同じ値を並べる。件数の上限で省いたと書き添えさせるために使う。
 *
 * @param count 並べる数。
 * @param value 並べる値。
 */
export function times<T>(count: number, value: T): T[] {
  return Array.from({ length: count }, () => value);
}
