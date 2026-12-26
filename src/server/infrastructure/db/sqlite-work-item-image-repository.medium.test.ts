import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { sql } from "drizzle-orm";

import type { NewWorkItem } from "@/server/domain/work-item";
import type { NewWorkItemImage } from "@/server/domain/work-item-image";
import type { AppDatabase } from "@/server/infrastructure/db/open-database";
import { createSqliteWorkItemImageRepository } from "@/server/infrastructure/db/sqlite-work-item-image-repository";
import { createSqliteWorkItemRepository } from "@/server/infrastructure/db/sqlite-work-item-repository";
import { openTestDatabase } from "@/server/infrastructure/db/test-database.test-support";

const AT = new Date("2026-12-26T09:00:00.000Z");

let db: AppDatabase;

beforeEach(() => {
  db = openTestDatabase();
});

afterEach(() => {
  db.$client.close();
});

function item(id: string): NewWorkItem {
  return {
    id,
    title: "See it",
    kind: "feature",
    description: "",
    productId: null,
    repository: null,
    source: "ui",
    status: "todo",
    causedBy: null,
    createdAt: AT,
    updatedAt: AT,
  };
}

function image(id: string, bytes: readonly number[] = [1]): NewWorkItemImage {
  return {
    id,
    mediaType: "image/png",
    createdAt: AT,
    data: new Uint8Array(bytes),
  };
}

function add(id: string, images: readonly NewWorkItemImage[]) {
  createSqliteWorkItemRepository(db).add(item(id), images);
}

const images = () => createSqliteWorkItemImageRepository(db);

function addFailure(reason: string, count: number) {
  db.run(
    sql`INSERT INTO work_item_image_failures (work_item_id, reason, count) VALUES ('a', ${reason}, ${count})`,
  );
}

describe("createSqliteWorkItemImageRepository", () => {
  test("lists the images of the item in the order they were attached", () => {
    add("a", [image("z", [1, 2]), image("b")]);
    add("other", [image("c")]);

    expect(images().list("a")).toEqual([
      { id: "z", mediaType: "image/png", byteSize: 2 },
      { id: "b", mediaType: "image/png", byteSize: 1 },
    ]);
  });

  test("finds the bytes of an image, also when they are a part of a larger buffer", () => {
    const data = new Uint8Array([9, 1, 2, 3, 9]).subarray(1, 4);
    add("a", [{ ...image("z"), data }]);

    expect(new Uint8Array(images().find("a", "z")?.data ?? [])).toEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  test.each([
    ["the address of an image from an Issue", "https://e.com/a"],
    ["no address for an image attached on the screen", null],
  ])("finds %s", (_case, sourceUrl) => {
    add("a", [image("z")]);
    db.run(sql`UPDATE work_item_images SET source_url = ${sourceUrl}`);

    expect(images().find("a", "z")?.sourceUrl).toBe(sourceUrl);
  });

  test("does not find the image of another item", () => {
    add("a", []);
    add("other", [image("z")]);

    expect(images().find("a", "z")).toBeUndefined();
  });

  test("removes one image", () => {
    add("a", [image("z"), image("b")]);

    expect([
      images().remove("a", "z"),
      images()
        .list("a")
        .map(({ id }) => id),
    ]).toEqual([true, ["b"]]);
  });

  test("does not remove the image of another item", () => {
    add("a", []);
    add("other", [image("z")]);

    expect([images().remove("a", "z"), images().list("other").length]).toEqual([
      false,
      1,
    ]);
  });

  test("leaves neither the item nor an image when one image cannot be written", () => {
    expect(() => add("a", [image("same"), image("same")])).toThrow();

    expect([
      createSqliteWorkItemRepository(db).findById("a"),
      images().list("a"),
    ]).toEqual([undefined, []]);
  });

  test("lists how many images could not be taken in, by reason", () => {
    add("a", []);
    addFailure("too_large", 1);
    addFailure("not_attachment", 2);

    expect(images().listFailures("a")).toEqual([
      { reason: "not_attachment", count: 2 },
      { reason: "too_large", count: 1 },
    ]);
  });

  test("throws for a reason that it does not know", () => {
    add("a", []);
    addFailure("lost", 1);

    expect(() => images().listFailures("a")).toThrow(
      "The work item a has an unknown reason of an image failure",
    );
  });

  test("throws for a media type that it does not know", () => {
    add("a", [image("z")]);
    db.run(sql`UPDATE work_item_images SET media_type = 'image/svg+xml'`);

    expect(() => images().list("a")).toThrow(
      "The image z has an unknown media type",
    );
  });
});
