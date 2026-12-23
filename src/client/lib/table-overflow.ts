/** 横にあふれるかを測れる箱。要素の `scrollWidth` と `clientWidth` である。 */
type MeasuredBox = {
  readonly scrollWidth: number;
  readonly clientWidth: number;
};

/** 属性を付け外しできる箱。 */
type AttributeBox = {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
};

// あふれている間だけ付ける属性。読み上げが、名前(「表」か「図」)の付いた領域と伝え、キーボードの人が、矢印で横に動かせるようにする。
// 名前を付ける属性(`aria-label`、`aria-labelledby`)は、役割(`role`)と同じ間だけ付ける。役割のない箱に名前を付けることは、ARIA が禁じている。
const OVERFLOW_ATTRIBUTES: readonly (readonly [string, string])[] = [
  ["role", "region"],
  ["tabindex", "0"],
];
const NAME_ATTRIBUTES = ["aria-label", "aria-labelledby"] as const;

// 表に表題(`caption`)があれば、その id。領域の名前に使う。
function captionIdOf(
  box: Pick<HTMLElement, "querySelector">,
): string | undefined {
  const id = box.querySelector("caption[id]")?.id;
  return id === "" ? undefined : id;
}

/**
 * 箱が、中身で横にあふれているか。あふれていれば、横にスクロールできる。
 *
 * @param box 測る箱。
 */
export function overflowsHorizontally(box: MeasuredBox): boolean {
  return box.scrollWidth > box.clientWidth;
}

/**
 * 横にあふれているかに合わせて、箱の属性を付け外す。
 *
 * あふれている間は、領域の役割と名前と、キーボードの止まり先(`tabindex="0"`)を付ける。
 * あふれていなければ、すべて外す。あふれない表が、読み上げの領域と止まり先を増やさないため。
 * Chrome は、あふれた箱を自分で止まり先にするが、ほかのブラウザは違う。どれでも、キーボードで横に動かせるようにする。
 * 名前は、表題の id があればそれを指し(`aria-labelledby`)、なければ `name` にする(`aria-label`)。
 *
 * @param box 属性を付け外す箱。
 * @param overflowing 横にあふれているか。
 * @param captionId 表の表題の id。ない表は undefined。
 * @param name 表題がないときの、箱の名前。省くと「表」。
 */
export function applyOverflowAttributes(
  box: AttributeBox,
  overflowing: boolean,
  captionId?: string,
  name = "表",
): void {
  if (!overflowing) {
    for (const [attribute] of OVERFLOW_ATTRIBUTES)
      box.removeAttribute(attribute);
    for (const attribute of NAME_ATTRIBUTES) box.removeAttribute(attribute);
    return;
  }
  for (const [attribute, value] of OVERFLOW_ATTRIBUTES)
    box.setAttribute(attribute, value);
  // 名前は、どちらか1つだけ付ける。`aria-labelledby` が `aria-label` に勝つので、片方を外す。
  if (captionId === undefined) {
    box.setAttribute("aria-label", name);
    box.removeAttribute("aria-labelledby");
  } else {
    box.setAttribute("aria-labelledby", captionId);
    box.removeAttribute("aria-label");
  }
}

/**
 * 横にスクロールする箱の `ref` を作る。あふれている間だけ、属性を付ける(`applyOverflowAttributes`)。
 *
 * 箱の中の表に、id のある表題(`caption`)があれば、領域の名前はその表題にする。なければ `name` にする。
 * 付けるのは、箱の大きさと、中身の大きさが変わるたびである(`ResizeObserver`)。
 * 画面の描き直しを起こさず、属性を直に付け外す。React は、この属性を持たないので、描き直しても消さない。
 * 最初の描画では、属性を付けない(あふれは、描いてからでないと測れない)。
 *
 * 描くたびに作ると、React が付け直すので、部品の外で1回だけ作る。
 *
 * @param name 表題がないときの、箱の名前。
 * @returns 箱を受け取り、外れるときに呼ぶ、観察をやめる関数を返す `ref`。
 */
export function watchOverflow(name: string) {
  return (box: HTMLDivElement | null): (() => void) | undefined => {
    if (box === null) return undefined;
    const update = () =>
      applyOverflowAttributes(
        box,
        overflowsHorizontally(box),
        captionIdOf(box),
        name,
      );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(box);
    if (box.firstElementChild !== null) observer.observe(box.firstElementChild);
    return () => observer.disconnect();
  };
}

/** 表を包む箱の `ref`(`watchOverflow`)。 */
export const watchTableOverflow = watchOverflow("表");
