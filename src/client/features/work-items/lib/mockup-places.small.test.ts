import { describe, expect, test } from "bun:test";

import {
  choosePlace,
  groupPlaces,
  MOCKUP_PLACE_LIMITS,
  type MockupPlace,
  numberPlaces,
  type PlaceElement,
} from "@/client/features/work-items/lib/mockup-places";
import { MOCKUP_REDO_LIMITS } from "@/server/domain/mockup-revision";

// 単体テストには DOM がないので、番号を振るのに読む部分だけを持つ木を、`HTMLRewriter` で作る。
// 本物の DOM と枠で番号が付くことは、`e2e/interactions/mockup-redo.e2e.ts` が確かめる。
class Element implements PlaceElement<Element> {
  readonly children: Element[] = [];
  readonly childNodes: { nodeType: number; nodeValue: string | null }[] = [];

  constructor(
    readonly localName: string,
    readonly attributes: ReadonlyMap<string, string>,
  ) {}

  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }

  // 中身は使わないので、開始のタグだけにする。
  get outerHTML() {
    const attributes = Array.from(
      this.attributes,
      ([name, value]) => ` ${name}="${value}"`,
    );
    return `<${this.localName}${attributes.join("")}>`;
  }

  append(child: Element) {
    this.children.push(child);
    this.childNodes.push({ nodeType: 1, nodeValue: null });
  }
}

function treeOf(html: string): Element {
  const root = new Element("html", new Map());
  const open = [root];
  const top = () => open.at(-1) ?? root;
  new HTMLRewriter()
    .on("*", {
      element(element) {
        const child = new Element(
          element.tagName,
          new Map(Array.from(element.attributes, ([name, v]) => [name, v])),
        );
        top().append(child);
        if (!element.canHaveContent) return;
        open.push(child);
        element.onEndTag(() => void open.pop());
      },
      comments() {
        top().childNodes.push({ nodeType: 8, nodeValue: "comment" });
      },
    })
    .onDocument({
      text({ text }) {
        if (text !== "")
          top().childNodes.push({ nodeType: 3, nodeValue: text });
      },
    })
    .transform(html);
  return root;
}

const placesOf = (html: string) =>
  numberPlaces(treeOf(html)).map(({ place }) => place);
const labelsOf = (html: string) => placesOf(html).map(({ label }) => label);

const place = (number: number, heading: string | null = null): MockupPlace => ({
  number,
  label: `Place ${number}`,
  heading,
  tag: "p",
  nth: number,
  html: "<p>",
});

describe("numberPlaces", () => {
  test("numbers the elements with words of their own, each cell by itself, in the order of the document", () => {
    const html =
      "<title>Not shown</title><h2>Orders</h2><div><div>#1</div><div>Ada</div></div><table><tr><td>#2</td><td>Bob</td></tr></table>";

    expect(placesOf(`<head><style>a{}</style></head>${html}`)).toMatchObject([
      { number: 1, label: "Not shown", heading: null, tag: "title", nth: 1 },
      { number: 2, label: "Orders", heading: null, tag: "h2", nth: 1 },
      { number: 3, label: "#1", heading: "Orders", tag: "div", nth: 2 },
      { number: 4, label: "Ada", heading: "Orders", tag: "div", nth: 3 },
      { number: 5, label: "#2", heading: "Orders", tag: "td", nth: 1 },
      { number: 6, label: "Bob", heading: "Orders", tag: "td", nth: 2 },
    ]);
  });

  test("leaves out the words inside words, but not the controls inside them", () => {
    expect(
      labelsOf("<p>See <b>all</b> of <a>the <i>list</i></a><!-- note -->.</p>"),
    ).toEqual(["See all of the list.", "リンク「the list」"]);
  });

  test("separates the words of blocks", () => {
    expect(labelsOf("<button><div>Save</div><div>now</div></button>")).toEqual([
      "ボタン「Save now」",
    ]);
  });

  test.each([
    ["the text", "<button>Send</button>", "ボタン「Send」"],
    [
      "aria-label",
      '<button aria-label="Send it">x</button>',
      "ボタン「Send it」",
    ],
    ["alt", '<img alt="Logo">', "画像「Logo」"],
    ["title", '<textarea title="Note">old</textarea>', "入力欄「Note」"],
    ["placeholder", '<input placeholder="Name">', "入力欄「Name」"],
    ["the value", '<input type="submit" value="Go">', "ボタン「Go」"],
    ["the role", '<div role="checkbox">All</div>', "チェックボックス「All」"],
    ["no name", "<select><option>One</option></select>", "選択欄"],
  ])("names a control by %s", (_name, html, label) => {
    expect(labelsOf(html)).toEqual([label]);
  });

  test("names a field by the label that points at it or holds it", () => {
    expect(
      labelsOf(
        '<label for="a">First</label><input id="a"><label><input type="radio">Second</label><input>',
      ),
    ).toEqual([
      "First",
      "入力欄「First」",
      "Second",
      "ラジオボタン「Second」",
      "入力欄",
    ]);
  });

  test("leaves out what is not shown, and the drawings that are decoration", () => {
    expect(
      labelsOf(
        '<script>a</script><noscript><p>b</p></noscript><template><p>c</p></template><input type="hidden"><p> </p><svg><symbol></symbol></svg><svg aria-hidden="true"></svg><button><svg><path></path></svg></button><svg aria-label="Chart"><text>e</text></svg><p>Shown<script>f</script></p>',
      ),
    ).toEqual(["ボタン", "画像「Chart」", "Shown"]);
  });

  test("keeps the last heading that has words", () => {
    expect(placesOf("<h1>Top</h1><h2></h2><p>a</p>").at(-1)?.heading).toBe(
      "Top",
    );
  });

  test("cuts the words and the HTML at the limits of the server, and closes the name", () => {
    const long = "🍎".repeat(400);
    const [heading, field] = placesOf(
      `<h1>${long}</h1><input placeholder="${long}">`,
    );
    const lengths = [heading?.label, field?.label, field?.heading, field?.html];

    expect(lengths.map((text) => Array.from(text ?? "").length)).toEqual([
      120, 120, 120, 300,
    ]);
    expect(field?.label).toEndWith("」");
  });

  test("puts the mark before an element that cannot hold it, and moves the marks that start at the same point", () => {
    const marks = numberPlaces(
      treeOf("<label><input><b>a</b> b</label><p>c <a>d</a></p>"),
    ).map(({ element, before, shift }) => [element.localName, before, shift]);

    expect(marks).toEqual([
      ["label", false, 0],
      ["input", true, 1],
      ["p", false, 0],
      ["a", false, 0],
    ]);
  });

  test("numbers nothing in a mockup of shapes only", () => {
    expect(placesOf("<div><div></div></div>")).toEqual([]);
  });
});

describe("MOCKUP_PLACE_LIMITS", () => {
  test("are the limits of the server", () => {
    const { places, placeText, placeHtml } = MOCKUP_REDO_LIMITS;

    expect(MOCKUP_PLACE_LIMITS).toEqual({
      places,
      text: placeText,
      html: placeHtml,
    });
  });
});

describe("groupPlaces", () => {
  test("groups the places in a row under the same heading", () => {
    const places = [place(1), place(2, "A"), place(3, "A"), place(4, "B")];

    expect(
      groupPlaces(places).map((group) => [
        group.heading,
        group.places.map(({ number }) => number),
      ]),
    ).toEqual([
      [null, [1]],
      ["A", [2, 3]],
      ["B", [4]],
    ]);
  });
});

describe("choosePlace", () => {
  const places = [1, 2, 3, 4, 5, 6].map((number) => place(number));
  const numbersOf = (chosen: readonly MockupPlace[], value: string) =>
    choosePlace(chosen, places, value).map(({ number }) => number);

  test("adds the chosen place to the end", () => {
    expect(numbersOf([place(3)], "1")).toEqual([3, 1]);
  });

  test.each([
    ["is chosen already", [place(1)], "1", [1]],
    ["is not in the mockup", [place(1)], "9", [1]],
    ["goes over the limit", places.slice(0, 5), "6", [1, 2, 3, 4, 5]],
  ])(
    "changes nothing for a place that %s",
    (_name, chosen, value, expected) => {
      expect(numbersOf(chosen, value)).toEqual(expected);
    },
  );
});
