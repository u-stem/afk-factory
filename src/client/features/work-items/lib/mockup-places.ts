import { MOCKUP_CONTROL_NAMES } from "@/shared/mockup-revision-text";

/**
 * 見本の場所の上限。
 *
 * - `places`: 1つの注文で選べる場所の数
 * - `text`: 場所の文と見出しの、それぞれの長さ(コードポイントの数)
 * - `html`: 場所の断片の長さ(コードポイントの数)
 *
 * サーバーの `MOCKUP_REDO_LIMITS`(src/server/domain/mockup-revision.ts)と同じ値である。層の向きで import できないので、同じ値かを、テストで確かめる。
 */
export const MOCKUP_PLACE_LIMITS = { places: 5, text: 120, html: 300 } as const;

/** 注文が指す場所。API に送る形である。 */
export type MockupPlace = {
  /** 見本に出した番号。1から始まる。 */
  readonly number: number;
  /** 要素の文。操作と画像では、呼び名と名前(`入力欄「名前で絞り込む」`)。 */
  readonly label: string;
  /** 要素の直前の見出し。なければ null。 */
  readonly heading: string | null;
  readonly tag: string;
  /** 見本の中で、同じ名前の要素の何番目か。1から始まる。 */
  readonly nth: number;
  readonly html: string;
};

/**
 * 番号を振るのに読む、要素の部分。DOM の `Element` が、そのまま当てはまる。
 *
 * 単体テストには DOM がないので、使う部分だけを求める。`Self` は、その要素の型である。
 */
export interface PlaceElement<Self> {
  readonly localName: string;
  readonly outerHTML: string;
  readonly children: Iterable<Self>;
  readonly childNodes: Iterable<{
    readonly nodeType: number;
    readonly nodeValue: string | null;
  }>;
  getAttribute(name: string): string | null;
}

/** 番号を振った要素。 */
export type NumberedElement<E> = {
  readonly element: E;
  readonly place: MockupPlace;
  /** 印を、要素の中の先頭でなく、直前に置くか。中に子を持てない要素である。 */
  readonly before: boolean;
  /**
   * 印を、配置から外して、要素の左上に結ぶか。文の途中に置く要素では偽で、印を文の流れに置く。
   * 途中で折り返すと、囲む箱の左上が、文の始まりから離れるためである。
   */
  readonly anchored: boolean;
  /** 同じ位置から始まる、外側の要素の印の数。印が重ならないよう、この数だけ右へずらす。 */
  readonly shift: number;
};

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;

// 画面に文を出さない要素。中も見ない。
const SILENT: ReadonlySet<string> = new Set([
  "head",
  "script",
  "style",
  "template",
  "noscript",
]);

// 中に印を入れられないか、中の要素に番号を振らない要素。
const CLOSED: ReadonlySet<string> = new Set([
  "input",
  "textarea",
  "select",
  "img",
  "svg",
]);

// 文の途中に置く要素。前後の文字と、間を空けずに続ける。
const INLINE: ReadonlySet<string> = new Set([
  "a",
  "abbr",
  "b",
  "code",
  "em",
  "i",
  "kbd",
  "mark",
  "s",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
]);

const HEADING = /^h[1-6]$/;

type ControlKind = keyof typeof MOCKUP_CONTROL_NAMES;

const INPUT_KINDS: Readonly<Record<string, ControlKind>> = {
  button: "button",
  submit: "button",
  reset: "button",
  image: "button",
  checkbox: "checkbox",
  radio: "radio",
};

const CONTROL_KINDS: Readonly<Record<string, ControlKind>> = {
  button: "button",
  textarea: "field",
  select: "choice",
  a: "link",
  img: "image",
};

const ROLE_KINDS: Readonly<Record<string, ControlKind>> = {
  button: "button",
  link: "link",
  textbox: "field",
  combobox: "choice",
  checkbox: "checkbox",
  radio: "radio",
  img: "image",
};

function oneLine(text: string): string {
  return text.replaceAll(/\s+/g, " ").trim();
}

function clip(text: string, max: number): string {
  return Array.from(text).slice(0, max).join("");
}

// 子を、書かれた順に読む。文字の片は文で、要素は要素で返す。
function* contentsOf<E extends PlaceElement<E>>(
  element: E,
): Generator<{ readonly text: string } | { readonly child: E }> {
  const children = Array.from(element.children);
  let index = 0;
  for (const { nodeType, nodeValue } of element.childNodes) {
    if (nodeType === TEXT_NODE) {
      yield { text: String(nodeValue) };
    } else if (nodeType === ELEMENT_NODE) {
      yield* children.slice(index, index + 1).map((child) => ({ child }));
      index += 1;
    }
  }
}

function textOf<E extends PlaceElement<E>>(element: E): string {
  if (SILENT.has(element.localName)) return "";
  return Array.from(contentsOf(element), (part) => {
    if ("text" in part) return part.text;
    const text = textOf(part.child);
    return INLINE.has(part.child.localName) ? text : ` ${text} `;
  }).join("");
}

function hasOwnText<E extends PlaceElement<E>>(element: E): boolean {
  return Array.from(contentsOf(element)).some(
    (part) => "text" in part && part.text.trim() !== "",
  );
}

// 操作か画像なら、その種類。飾りの図(読み上げに出さない `svg` と、使い回す図の置き場)は、画像に数えない。
function controlKindOf<E extends PlaceElement<E>>(
  element: E,
): ControlKind | undefined {
  const { localName: tag } = element;
  if (tag === "input") {
    const type = element.getAttribute("type")?.toLowerCase() ?? "text";
    return type === "hidden" ? undefined : (INPUT_KINDS[type] ?? "field");
  }
  if (tag === "svg") {
    const decoration =
      element.getAttribute("aria-hidden") === "true" ||
      Array.from(element.children).some(
        ({ localName }) => localName === "symbol",
      );
    return decoration ? undefined : "image";
  }
  return CONTROL_KINDS[tag] ?? ROLE_KINDS[element.getAttribute("role") ?? ""];
}

// 名前を探す属性。先にあるものを使う。
const NAME_ATTRIBUTES = ["aria-label", "alt", "title", "placeholder"] as const;

// 操作の名前。属性、中の文、結んだラベルの文、入っている値の順に探す。
function controlNameOf<E extends PlaceElement<E>>(
  element: E,
  labelText: string,
): string {
  const attributes = NAME_ATTRIBUTES.map((name) => element.getAttribute(name));
  const inner = CLOSED.has(element.localName) ? "" : textOf(element);
  const names = [
    attributes[0],
    inner,
    labelText,
    ...attributes.slice(1),
    element.getAttribute("value"),
  ];
  return names.map((name) => oneLine(name ?? "")).find(Boolean) ?? "";
}

function labelOf<E extends PlaceElement<E>>(
  element: E,
  kind: ControlKind | undefined,
  labelText: string,
): string {
  if (kind === undefined) {
    return clip(oneLine(textOf(element)), MOCKUP_PLACE_LIMITS.text);
  }
  const called = MOCKUP_CONTROL_NAMES[kind];
  const name = controlNameOf(element, labelText);
  // 閉じる「」まで入る長さに切る。
  const room = MOCKUP_PLACE_LIMITS.text - called.length - 2;
  return name === "" ? called : `${called}「${clip(name, room)}」`;
}

// 要素が、番号を振るものか。操作か画像なら種類を、文なら `text` を返す。
function foundIn<E extends PlaceElement<E>>(
  element: E,
  covered: boolean,
): ControlKind | "text" | "none" {
  const kind = controlKindOf(element);
  if (element.localName === "svg") {
    return covered || kind === undefined ? "none" : kind;
  }
  if (kind !== undefined) return kind;
  return !covered && !CLOSED.has(element.localName) && hasOwnText(element)
    ? "text"
    : "none";
}

/** 見本の状態を切り替えるラジオボタンの名前。書き方は、見本を描かせる指示(`afk-design-screen.md`)が決める。 */
export const STATE_SWITCH_NAME = "mockup-state";

function holdsStateSwitch<E extends PlaceElement<E>>(element: E): boolean {
  return Array.from(element.children).some(
    (child) =>
      (controlKindOf(child) === "radio" &&
        child.getAttribute("name") === STATE_SWITCH_NAME) ||
      (child.localName !== "fieldset" && holdsStateSwitch(child)),
  );
}

// 見本の状態の切り替えか。切り替えを中に持つだけの、外側の `fieldset` は当たらない。
function isStateSwitch<E extends PlaceElement<E>>(element: E): boolean {
  return element.localName === "fieldset" && holdsStateSwitch(element);
}

// 見本の説明か。作り物の値などの説明は、`<body>` の最後の `<details>` に畳ませる(`mockupReportPrompt`)。
function isNotes<E extends PlaceElement<E>>(parent: E, child: E): boolean {
  return (
    child.localName === "details" &&
    parent.localName === "body" &&
    Array.from(parent.children).at(-1) === child
  );
}

// `label` の `for` が指す ID と、その文。
function labelTextsOf<E extends PlaceElement<E>>(
  root: E,
): ReadonlyMap<string, string> {
  const texts = new Map<string, string>();
  const read = (element: E) => {
    const id = element.getAttribute("for");
    if (element.localName === "label" && id !== null) {
      texts.set(id, textOf(element));
    }
    for (const child of element.children) read(child);
  };
  read(root);
  return texts;
}

// 要素を見るときの、外側の様子。
type Around = {
  /** いちばん内側の、番号を振った要素の番号。なければ 0。0でなければ、中の文には、もう番号を振らない。 */
  readonly cover: number;
  /** 囲む `label` の文。 */
  readonly labelText: string;
  /** 同じ位置から始まる、外側の印の数。 */
  readonly shift: number;
};

/** 場所の選択欄の、見出しごとの区切り。 */
export type MockupPlaceGroup = {
  /** 区切りの名前になる見出し。最初の見出しより前なら null。 */
  readonly heading: string | null;
  /** 先頭の場所が、見出しを表すか。見出しが、番号を振った文や操作の途中にあると、表さないことがある。 */
  readonly titled: boolean;
  readonly places: readonly MockupPlace[];
};

/**
 * 見本の要素のうち、注文で指せるものに、文書の順に番号を振る。
 *
 * - 文: 直下に空白でない文字を持つ要素。その中の要素は除く。表でも `div` でも、行ではなくセルごとになる
 * - 操作と画像: ボタン、入力欄、リンク、画像。文の中にあっても振る
 * - 図(`svg`): 文と操作の外にあるものだけを、画像とする。文と操作の中の図は、飾りとみなす
 *
 * 見本の状態の切り替えと、最後に畳んだ見本の説明には、中の要素も含めて振らない。見本を見るためのもので、実物の画面には出ないためである。何番目か(`nth`)には数える。
 * 見えていない状態の要素にも振る。見本の切り替えは CSS だけで動くので、枠の外からは見分けられない。
 *
 * @param root 見本の根の要素。何番目か(`nth`)は、この中で数える。
 * @returns 番号を振った要素 `numbered` と、同じ場所を番号の順のまま見出しごとに分けた `groups`。番号を振る要素がなければ、どちらも空。
 */
export function numberPlaces<E extends PlaceElement<E>>(
  root: E,
): {
  readonly numbered: readonly NumberedElement<E>[];
  readonly groups: readonly MockupPlaceGroup[];
} {
  const numbered: NumberedElement<E>[] = [];
  const counts = new Map<string, number>();
  const labelTexts = labelTextsOf(root);
  let heading: string | null = null;
  let places: MockupPlace[] = [];
  const groups: MockupPlaceGroup[] = [{ heading, titled: false, places }];

  // 見出しから、新しい区切りを始める。見出しを表す場所をもう加えていたら、新しい区切りの先頭へ移す。
  const startGroup = (name: string, cover: number) => {
    const shown = cover > 0 && cover === numbered.length;
    const title = shown ? places.splice(-1) : [];
    heading = name;
    places = title;
    groups.push({ heading, titled: shown || cover === 0, places });
  };

  const pick = (
    element: E,
    kind: ControlKind | undefined,
    nth: number,
    around: Around,
  ) => {
    const labelText =
      labelTexts.get(element.getAttribute("id") ?? "") ?? around.labelText;
    const place = {
      number: numbered.length + 1,
      label: labelOf(element, kind, labelText),
      heading,
      tag: element.localName,
      nth,
      html: clip(element.outerHTML, MOCKUP_PLACE_LIMITS.html),
    };
    places.push(place);
    numbered.push({
      element,
      place,
      before: CLOSED.has(element.localName),
      anchored: !INLINE.has(element.localName),
      shift: around.shift,
    });
  };

  const visit = (element: E, around: Around, silent: boolean) => {
    const { localName: tag } = element;
    const nth = (counts.get(tag) ?? 0) + 1;
    counts.set(tag, nth);
    const quiet = silent || SILENT.has(tag) || isStateSwitch(element);
    const found = quiet ? "none" : foundIn(element, around.cover > 0);
    if (found !== "none") {
      pick(element, found === "text" ? undefined : found, nth, around);
    }
    const cover = found === "none" ? around.cover : numbered.length;
    if (HEADING.test(tag) && !quiet) {
      const name = clip(oneLine(textOf(element)), MOCKUP_PLACE_LIMITS.text);
      if (name !== "") startGroup(name, cover);
    }
    visitContents(element, around, {
      cover,
      picked: found !== "none",
      silent: quiet || CLOSED.has(tag),
    });
  };

  const visitContents = (
    element: E,
    around: Around,
    {
      cover,
      picked,
      silent,
    }: {
      readonly cover: number;
      readonly picked: boolean;
      readonly silent: boolean;
    },
  ) => {
    const labelText =
      element.localName === "label" ? textOf(element) : around.labelText;
    let shift = around.shift + (picked ? 1 : 0);
    for (const part of contentsOf(element)) {
      if ("child" in part) {
        visit(
          part.child,
          { cover, labelText, shift },
          silent || isNotes(element, part.child),
        );
        shift = 0;
      } else if (part.text.trim() !== "") {
        shift = 0;
      }
    }
  };

  visit(root, { cover: 0, labelText: "", shift: 0 }, false);
  return {
    numbered,
    groups: groups.filter((group) => group.places.length > 0),
  };
}

/**
 * 選択欄で選んだ番号の場所を、選んだ順の末尾に加える。
 *
 * もう選んでいるとき、上限まで選んでいるとき、番号に合う場所がないときは、変えない。
 *
 * @param chosen 選んだ場所。
 * @param places 見本の場所。
 * @param value 選択欄が返した値。番号の文字である。
 */
export function choosePlace(
  chosen: readonly MockupPlace[],
  places: readonly MockupPlace[],
  value: string,
): readonly MockupPlace[] {
  const place = places.find(({ number }) => String(number) === value);
  return place === undefined ||
    chosen.length >= MOCKUP_PLACE_LIMITS.places ||
    chosen.some(({ number }) => number === place.number)
    ? chosen
    : [...chosen, place];
}
