import { describe, expect, test } from "bun:test";

import {
  isAttachmentAddress,
  withoutImageReferences,
  withoutImageReferencesByLine,
} from "@/server/domain/image-references";

const ID = "0f6b1c52-9a3e-4d7c-8b21-5e0c9d1a7f44";
const RUN = "01a2afe9-8f04-760a-bf67-019af4430f31";
const ASSET = `https://github.com/user-attachments/assets/${ID}`;
const PRIVATE = `https://private-user-images.githubusercontent.com/1/2-${ID}.png?jwt=ey.J-x_y`;
const OLD = `https://user-images.githubusercontent.com/1/2-${ID}.png`;
const FILE = `/Users/me/.local/share/afk-factory/runs/${RUN}/images/image-1.png`;

describe("withoutImageReferences", () => {
  describe.each([
    ["an attachment", ASSET],
    ["a private image", PRIVATE],
    ["an old image", OLD],
    ["a file of the run", FILE],
    ["a file from the home folder", FILE.replace("/Users/me", "~")],
    ["a file URL", `file://${FILE}`],
    ["a file next to the worktree", "../images/image-12.jpg"],
    ["a file of another run", `../../${RUN}/images/image-2.webp`],
    ["the folder of the images", `/data/runs/${RUN}/images/`],
    ["an address in capitals", ASSET.toUpperCase()],
    ["an address with a port", ASSET.replace(".com/", ".com:443/")],
    ["an address without a scheme", ASSET.replace("https://", "")],
  ])("%s", (_, reference) => {
    test.each([
      [
        "an image",
        `Before\n\n![shot](${reference})\n\nAfter`,
        "Before\n\n\nAfter",
      ],
      ["an image with a title", `a ![s](${reference} "t") b`, "a b"],
      ["an image in brackets", `a ![s [1]](<${reference}>) b`, "a b"],
      ["a link", `See [the shot](${reference}).`, "See the shot."],
      ["a linked image", `x [![s](${reference})](${reference}) y`, "x y"],
      ["a tag", `a <img width="1"\nsrc="${reference}" alt="s"> b`, "a b"],
      ["an anchor", `a <a href="${reference}">the shot</a> b`, "a the shot b"],
      ["an autolink", `a <${reference}> b`, "a b"],
      ["inline code", `a \`${reference}\` b`, "a b"],
      ["parentheses", `画像（${reference}）のとおり`, "画像のとおり"],
      ["the mark of an image", `a (image: ${reference}) b`, "a b"],
      ["a bare text", `a ${reference} b`, "a b"],
      ["a text without spaces", `画像は${reference}です。`, "画像はです。"],
      ["the end of a sentence", `See ${reference}.`, "See ."],
      [
        "a list item",
        `- one\n- ${reference}\n- [ ] ${reference}\n- two`,
        "- one\n- two",
      ],
      ["a code block", `\`\`\`\n${reference}\n\`\`\``, "```\n```"],
      [
        "a definition",
        `a ![s][Shot] [b][shot] [shot][] ![shot] [c][other] d\n\n[shot]: ${reference} "t"\n[other]: https://example.com`,
        "a b shot [c][other] d\n\n[other]: https://example.com",
      ],
    ])("is removed from %s", (_name, text, expected) => {
      const written = withoutImageReferences(text);

      expect(written).toBe(expected);
      expect(withoutImageReferences(written)).toBe(written);
    });
  });

  test("becomes empty when the text is only a reference", () => {
    expect(withoutImageReferences(`![s](${ASSET})`)).toBe("");
  });

  test("removes a reference that the removal joined together", () => {
    const text = `https://user-images.github${ASSET}?usercontent.com/1/2.png`;
    const split = `https://user-images.github<${ASSET}>usercontent.com/1/2.png`;

    expect(withoutImageReferences(text)).not.toContain("user-attachments");
    expect(withoutImageReferences(split)).toBe("");
  });

  test.each([
    ["another site", "![s](https://example.com/images/image-1.png)"],
    [
      "another site with the same path",
      `https://example.com/runs/${RUN}/images/x.png`,
    ],
    ["a similar host", `https://my-github.com/user-attachments/assets/${ID}`],
    [
      "a similar image host",
      "https://user-images.githubusercontent.com.example.com/1",
    ],
    [
      "a file attached to an issue",
      "https://github.com/user-attachments/files/1/a.zip",
    ],
    [
      "the name of a host",
      "`user-images.githubusercontent.com` と `github.com/user-attachments/assets/` を許す",
    ],
    ["the path of a run in a document", "`runs/<ID>/images/` に置く"],
    [
      "an image of the repository",
      "![s](docs/images/image-1.png) ../images/logo.png",
    ],
    ["another folder of a run", `runs/${RUN}/images-old/a.png runs/${RUN}/ext`],
    ["a comparison", "a <b and c> d  \n"],
  ])("keeps %s", (_, text) => {
    expect(withoutImageReferences(text)).toBe(text);
  });

  test("keeps the text between an inequality sign and a tag", () => {
    expect(withoutImageReferences(`if a <b then\n\n${ASSET}\n\nc> d`)).toBe(
      "if a <b then\n\n\nc> d",
    );
  });

  test.each([
    ["brackets", "[".repeat(60_000)],
    ["path characters", "a/".repeat(30_000)],
    ["tags", "<img ".repeat(12_000)],
    ["anchors", `<a ${ASSET}>`.repeat(800)],
  ])("finishes on a long text of %s", (_, text) => {
    const startedAt = performance.now();

    withoutImageReferences(`${text} ${ASSET}`);

    expect(performance.now() - startedAt).toBeLessThan(5_000);
  });
});

describe("withoutImageReferencesByLine", () => {
  test("keeps the number of the lines", () => {
    expect(withoutImageReferencesByLine(`- a\n- ${ASSET}\n- b ${ASSET}`)).toBe(
      "- a\n\n- b",
    );
  });

  test("does not read a tag over the lines", () => {
    expect(
      withoutImageReferencesByLine(`a <img\n</details>\nb ${ASSET}>`),
    ).toBe("a <img\n</details>\nb >");
  });
});

describe("isAttachmentAddress", () => {
  test("accepts only a whole address of an attachment", () => {
    expect(isAttachmentAddress(ASSET)).toBe(true);
    expect(isAttachmentAddress(`${ASSET} and more`)).toBe(false);
    expect(isAttachmentAddress("https://example.com/a.png")).toBe(false);
  });
});
