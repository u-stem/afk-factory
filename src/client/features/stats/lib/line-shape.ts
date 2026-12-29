/** 折れ線の点1つ。座標は、`viewBox="0 0 100 100"` の中の値で、原点は左上である。 */
export type LinePoint = {
  /** 区切りの位置。値のない区切りも数える。 */
  readonly index: number;
  readonly x: number;
  readonly y: number;
};

/** 大きな数字の下に出す、小さな推移の形。 */
export type Sparkline =
  | {
      readonly form: "bars";
      /** 区切りごとの棒の高さ。いちばん高い棒を 100 とする。棒のない区切りは 0。 */
      readonly heights: readonly number[];
    }
  | {
      readonly form: "line";
      /** 線の `d`。 */
      readonly path: string | undefined;
      /** 値のある区切りの点の位置。値のない区切りには置かない。 */
      readonly dots: readonly { readonly x: number; readonly y: number }[];
    };

// 座標は、文字列を短く、試験の期待値を読みやすくするため、小数第2位に丸める。
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * 区切りの枠の真ん中の、横の位置を返す。
 *
 * @param index 区切りの位置。0 から。
 * @param count 区切りの数。
 * @returns 横の位置。グラフの幅を 100 とする。
 */
export function slotCenter(index: number, count: number): number {
  return round(((index + 0.5) / count) * 100);
}

/**
 * 区切りごとの値から、折れ線の点を作る。
 *
 * 点の横は区切りの枠の真ん中、縦は 0 を下端、`top` を上端として決める。
 * 値のない区切り(null)は、点にしない。0 にもしない。
 *
 * @param values 区切りごとの値。古い順。値を出せない区切りは null。
 * @param top 縦軸の上端の値。0 より大きいこと。
 * @returns 区切りごとの点。値のない区切りは undefined。
 */
export function linePoints(
  values: readonly (number | null)[],
  top: number,
): (LinePoint | undefined)[] {
  return values.map((value, index) =>
    value === null
      ? undefined
      : {
          index,
          x: slotCenter(index, values.length),
          y: round(100 - (value / top) * 100),
        },
  );
}

/**
 * 点の並びから、折れ線の `d` を作る。
 *
 * 値のない区切りは、前後の点をつないでまたぐ。1つの流れとして読めるようにするため。
 *
 * @param points 区切りごとの点。値のない区切りは undefined。
 * @returns `d` の文字列。点が2つに満たなければ undefined(線は引けない)。
 */
export function linePath(
  points: readonly (LinePoint | undefined)[],
): string | undefined {
  const valued = points.filter((point) => point !== undefined);
  if (valued.length < 2) return undefined;
  return valued
    .map((point, index) => `${index === 0 ? "M" : "L"} ${point.x} ${point.y}`)
    .join(" ");
}

/**
 * 点の並びから、線の下を下端まで塗る形の `d` を作る。
 *
 * @param points 区切りごとの点。値のない区切りは undefined。
 * @returns `d` の文字列。点が2つに満たなければ undefined。
 */
export function areaPath(
  points: readonly (LinePoint | undefined)[],
): string | undefined {
  const valued = points.filter((point) => point !== undefined);
  const first = valued[0];
  const last = valued.at(-1);
  if (valued.length < 2 || first === undefined || last === undefined) {
    return undefined;
  }
  const line = valued.map((point) => `L ${point.x} ${point.y}`).join(" ");
  return `M ${first.x} 100 ${line} L ${last.x} 100 Z`;
}

/**
 * 区切りごとの値から、大きな数字の下に出す小さな推移を作る。
 *
 * 値のある区切りが2つに満たなければ、推移とは言えないので、何も描かない。
 * 折れ線は、値のある区切りごとに点を置き、点を順に結ぶ(`linePath`)。
 * 縦は 0 から、いちばん大きい値までにする。
 *
 * @param values 区切りごとの値。古い順。値を出せない区切りは null。
 * @param form 棒か折れ線か。
 * @returns 小さな推移。描くものがなければ undefined。
 */
export function sparklineOf(
  values: readonly (number | null)[],
  form: "bars" | "line",
): Sparkline | undefined {
  // 値があると数えるのは、折れ線なら null でない区切り、棒なら 0 より大きい区切り。棒は 0 を描かない。
  const valued = values.flatMap((value) =>
    value !== null && (form === "line" || value > 0) ? [value] : [],
  );
  if (valued.length < 2) return undefined;
  const max = Math.max(...valued);
  if (form === "bars") {
    return {
      form,
      heights: values.map((value) =>
        value === null ? 0 : round((value / max) * 100),
      ),
    };
  }
  const points = linePoints(values, max > 0 ? max : 1);
  return {
    form,
    path: linePath(points),
    dots: points.flatMap((point) =>
      point === undefined ? [] : [{ x: point.x, y: point.y }],
    ),
  };
}
