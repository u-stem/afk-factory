import { describe, expect, test } from "bun:test";

import { refusalOf } from "./rules";

const READ = "query { viewer { login } }";

const refused = (args: readonly string[]) =>
  refusalOf(args, (query) => query === READ) !== undefined;

describe("refusalOf", () => {
  test.each([
    ["auth status", "auth status --hostname github.com --active".split(" ")],
    ["a read query", ["api", "graphql", "-f", `query=${READ}`, "-F", "n=1"]],
    ["a paginated read", ["api", "repos/a/b/rulesets", "--paginate"]],
    ["a GET with fields", "api --method GET repos/a/b -f page=1".split(" ")],
    ["pr view", "pr view 1 -R a/b --json body".split(" ")],
    ["pr list", "pr list -R a/b --head x --state open --limit 1".split(" ")],
    ["issue view", "issue view 1 -R a/b --json body".split(" ")],
  ])("lets %s through", (_case, args) => {
    expect(refused(args)).toBe(false);
  });

  test.each([
    ["another query", ["api", "graphql", "-f", "query=mutation { x }"]],
    ["a body on standard input", ["api", "graphql", "--input", "-"]],
    ["two queries", ["api", "graphql", "-f", `query=${READ}`, "-f", "query=x"]],
    ["a file read", ["api", "graphql", "-f", `query=${READ}`, "-F", "a=@f"]],
    ["a POST", "api --method POST repos/a/b --input -".split(" ")],
    ["fields without GET", ["api", "repos/a/b/labels", "-f", "name=x"]],
    ["a method flag", ["api", "repos/a/b", "-X", "DELETE"]],
    ["a path outside repos", ["api", "user/repos"]],
    ["pr create", "pr create -R a/b".split(" ")],
    ["pr edit", "pr edit 1 -R a/b --body-file -".split(" ")],
    ["pr close", "pr close 1 -R a/b".split(" ")],
    ["label create", "label create --repo a/b x".split(" ")],
    ["repo create", "repo create --private -- a/b".split(" ")],
    ["an unknown option", "pr view 1 -R a/b --web".split(" ")],
  ])("refuses %s", (_case, args) => {
    expect(refused(args)).toBe(true);
  });
});
