import { describe, expect, test } from "bun:test";

import {
  countImageFailures,
  countWrittenAttachments,
  imageSourceUrl,
  isAttachedImageUrl,
  isImageHostUrl,
} from "@/server/domain/issue-image";

const UUID = "00000000-1111-2222-3333-444444444444";
const PRIVATE = `https://private-user-images.githubusercontent.com/1/2-${UUID}.png`;
const ASSET = `https://github.com/user-attachments/assets/${UUID}`;

describe("isAttachedImageUrl", () => {
  test.each([
    ["rendered address with a token", `${PRIVATE}?jwt=a.b.c`],
    ["older host", "https://user-images.githubusercontent.com/1/2-a.png"],
    ["written address", ASSET],
  ])("accepts an image attached to GitHub (%s)", (_case, address) => {
    expect(isAttachedImageUrl(address)).toBe(true);
  });

  test.each([
    ["camo", "https://camo.githubusercontent.com/3fa2/6874"],
    ["another site", "https://example.com/a.png"],
    ["no encryption", PRIVATE.replace("https:", "http:")],
    ["port", PRIVATE.replace(".com/", ".com:8443/")],
    ["user name", PRIVATE.replace("https://", "https://me@")],
    ["password", PRIVATE.replace("https://", "https://:secret@")],
    ["host as a prefix", PRIVATE.replace(".com/", ".com.example.com/")],
    ["host as a suffix", PRIVATE.replace("https://", "https://x.")],
    ["file in a repository", "https://github.com/acme/blog/raw/main/a.png"],
    ["raw host", "https://raw.githubusercontent.com/acme/blog/main/a.png"],
    ["path that leaves the assets", `${ASSET}/../../../logout`],
    [
      "written path on another site",
      ASSET.replace("github.com", "example.com"),
    ],
    ["path before the assets", ASSET.replace(".com/", ".com/acme/")],
    ["path after the UUID", `${ASSET}/a.png`],
    ["attached file", "https://github.com/user-attachments/files/1/a.png"],
    [
      "S3",
      "https://github-production-user-asset-6210df.s3.amazonaws.com/1/2.png",
    ],
    ["data", "data:image/png;base64,AAAA"],
    ["relative address", "/a.png"],
  ])("refuses any other address (%s)", (_case, address) => {
    expect(isAttachedImageUrl(address)).toBe(false);
  });
});

describe("isImageHostUrl", () => {
  test("accepts a host that holds only images", () => {
    expect(isImageHostUrl(PRIVATE)).toBe(true);
  });

  test.each([
    ["written address", ASSET],
    ["another site", "https://example.com/a.png"],
    ["not an address", ""],
  ])("refuses the others (%s)", (_case, address) => {
    expect(isImageHostUrl(address)).toBe(false);
  });
});

describe("imageSourceUrl", () => {
  test("leaves out the token", () => {
    expect(imageSourceUrl(`${PRIVATE}?jwt=a.b.c#d`)).toBe(PRIVATE);
  });
});

describe("countWrittenAttachments", () => {
  test.each([
    ["Markdown", `![shot](${ASSET})`, 1],
    ["HTML", `<img width="10" alt="shot" src="${ASSET}" />`, 1],
    ["same address twice", `![a](${ASSET})\n![b](${ASSET})`, 1],
    ["link", `[shot](${ASSET})`, 0],
    ["another site", "![a](https://example.com/a.png)", 0],
    ["no image", "text", 0],
  ])("counts the attached images (%s)", (_case, body, count) => {
    expect(countWrittenAttachments(body)).toBe(count);
  });
});

describe("countImageFailures", () => {
  test("adds up the same reasons", () => {
    expect(
      countImageFailures(["too_large", "fetch_failed", "too_large"]),
    ).toEqual([
      { reason: "too_large", count: 2 },
      { reason: "fetch_failed", count: 1 },
    ]);
  });
});
