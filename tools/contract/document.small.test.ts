import { describe, expect, test } from "bun:test";

import { isReadDocument } from "./document";

describe("a GraphQL document that only reads", () => {
  test.each([
    ["a query", "query { viewer { login } }"],
    ["the short form", "{ viewer { login } }"],
    ["leading whitespace and commas", "\n\t , query Q { a }"],
    ["a comment that names a mutation", "# mutation {\nquery { a }"],
    ["a fragment before the query", "fragment F on T { a }\nquery { ...F }"],
    ["several queries", "query A { a }\nquery B { b }"],
    ["a string that looks like a mutation", 'query { a(s: "} mutation {") }'],
    ["a block string", 'query { a(s: """\n} mutation \\""" {""") }'],
    ["an object as a default value", "query($f: F = {a: 1}) @d { a(f: $f) }"],
  ])("accepts %s", (_, document) => {
    expect(isReadDocument(document)).toBe(true);
  });
});

describe("a GraphQL document that may do more than read", () => {
  test.each([
    ["a mutation", "mutation { a }"],
    ["a mutation after whitespace", " \n\t mutation M { a }"],
    ["a mutation after a comment", "# query\nmutation { a }"],
    ["a mutation after a comment that ends with a CR", "# q\rmutation { a }"],
    ["a mutation after a fragment", "fragment F on T { a } mutation { ...F }"],
    ["a mutation after a query", "query A { a } mutation B { b }"],
    ["a mutation after the short form", "{ a } mutation { b }"],
    ["a mutation with a description", '"query" mutation { a }'],
    ["a subscription", "subscription { a }"],
    ["a fragment alone", "fragment F on T { a }"],
    ["an empty document", "  # nothing\n"],
    ["an unclosed selection", "query { a"],
    ["an extra closing brace", "query { a } }"],
    ["an extra closing parenthesis", "query )( { a }"],
    ["an unclosed string", 'query { a(s: "x) }'],
  ])("refuses %s", (_, document) => {
    expect(isReadDocument(document)).toBe(false);
  });
});
