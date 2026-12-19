import { describe, expect, test } from "bun:test";

import {
  escapeXml,
  isXmlText,
  parsePlist,
  readInstalled,
  renderPlist,
  SERVICE_LABEL,
} from "@/cli/service/plist";

const SPEC = {
  label: SERVICE_LABEL,
  programArguments: ["/Users/example/.mise/bin/bun", "src/server/main.ts"],
  workingDirectory: "/Users/example/afk-factory",
  environment: { NODE_ENV: "production", PATH: "/usr/bin:/bin" },
  logPath: "/Users/example/Library/Logs/afk-factory/server.log",
} as const;

describe("renderPlist", () => {
  test("writes the whole plist text", () => {
    expect(renderPlist(SPEC)).toBe(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>afk-factory.server</string>
  <key>ProgramArguments</key>
  <array>
    <string>/Users/example/.mise/bin/bun</string>
    <string>src/server/main.ts</string>
  </array>
  <key>WorkingDirectory</key>
  <string>/Users/example/afk-factory</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>NODE_ENV</key>
    <string>production</string>
    <key>PATH</key>
    <string>/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>30</integer>
  <key>ProcessType</key>
  <string>Interactive</string>
  <key>StandardOutPath</key>
  <string>/Users/example/Library/Logs/afk-factory/server.log</string>
  <key>StandardErrorPath</key>
  <string>/Users/example/Library/Logs/afk-factory/server.log</string>
</dict>
</plist>
`);
  });

  test("writes a one-shot job without KeepAlive and ThrottleInterval", () => {
    const text = renderPlist({ ...SPEC, oneShot: true });

    expect([
      text.includes("<key>RunAtLoad</key>"),
      text.includes("<key>KeepAlive</key>"),
      text.includes("<key>ThrottleInterval</key>"),
    ]).toEqual([true, false, false]);
  });

  test("gives a one-shot job five minutes between SIGTERM and SIGKILL", () => {
    expect(renderPlist({ ...SPEC, oneShot: true })).toContain(
      "<key>ExitTimeOut</key>\n  <integer>300</integer>",
    );
  });

  test("leaves the default of launchd to the service", () => {
    expect(renderPlist(SPEC)).not.toContain("ExitTimeOut");
  });

  test("reads a one-shot job back as the same definition", () => {
    const text = renderPlist({ ...SPEC, oneShot: true });

    expect(readInstalled(text)).toEqual(SPEC);
  });

  test("sorts the environment variables by name", () => {
    const text = renderPlist({
      ...SPEC,
      environment: { PATH: "/bin", NODE_ENV: "production", LANG: "C" },
    });

    expect(text.indexOf("<key>LANG</key>")).toBeLessThan(
      text.indexOf("<key>NODE_ENV</key>"),
    );
  });

  test("refuses text that XML cannot carry", () => {
    expect(() =>
      renderPlist({ ...SPEC, workingDirectory: "/tmp/a\u0001b" }),
    ).toThrow("XML");
  });
});

describe("escapeXml", () => {
  test.each([
    ["ampersand", "a&b", "a&amp;b"],
    ["less than", "a<b", "a&lt;b"],
    ["greater than", "a>b", "a&gt;b"],
    ["double quote", 'a"b', "a&quot;b"],
    ["single quote", "a'b", "a&apos;b"],
    ["an entity-like text", "&amp;", "&amp;amp;"],
    ["space", "a b", "a b"],
    ["non-ASCII", "/Users/例/ファイル", "/Users/例/ファイル"],
  ])("escapes %s", (_case, input, expected) => {
    expect(escapeXml(input)).toBe(expected);
  });
});

describe("isXmlText", () => {
  test.each([
    ["plain", "abc", true],
    ["tab and newline", "a\tb\n", true],
    ["non-ASCII", "日本語", true],
    ["an emoji (surrogate pair)", "a\u{1F600}b", true],
    ["NUL", "a\u0000b", false],
    ["a control character", "a\u001Bb", false],
    ["U+FFFE", "a\uFFFEb", false],
    ["a lone surrogate", "a\uD800b", false],
  ])("judges %s", (_case, text, expected) => {
    expect(isXmlText(text)).toBe(expected);
  });
});

describe("parsePlist", () => {
  const TRICKY = {
    ...SPEC,
    programArguments: ["/Users/example/My Tools/b&b/bun", "src/server/main.ts"],
    workingDirectory: "/Users/example/<repo> & 'co' \"x\"/日本語 dir",
    environment: {
      NODE_ENV: "production",
      PATH: "/Users/example/a&b:/Users/example/<c>:/usr/bin",
      LANG: "ja_JP.UTF-8",
      EMPTY: "",
    },
  };

  test("reads back what renderPlist wrote", () => {
    const parsed = readInstalled(renderPlist(TRICKY));

    expect(parsed).toEqual({
      label: SERVICE_LABEL,
      programArguments: TRICKY.programArguments,
      workingDirectory: TRICKY.workingDirectory,
      environment: TRICKY.environment,
      logPath: TRICKY.logPath,
    });
  });

  test("reads booleans and integers", () => {
    const value = parsePlist(renderPlist(SPEC));

    expect(value instanceof Map ? value.get("ThrottleInterval") : null).toBe(
      30,
    );
  });

  test("reads RunAtLoad as true", () => {
    const value = parsePlist(renderPlist(SPEC));

    expect(value instanceof Map ? value.get("RunAtLoad") : null).toBe(true);
  });

  test("reads false and self-closing empty strings", () => {
    const value = parsePlist(
      `<plist version="1.0"><dict><key>A</key><false/><key>B</key><string/></dict></plist>`,
    );

    expect(
      value instanceof Map ? [value.get("A"), value.get("B")] : null,
    ).toEqual([false, ""]);
  });

  test("reads an empty array", () => {
    expect(parsePlist(`<plist version="1.0"><array/></plist>`)).toEqual([]);
  });

  test("skips comments", () => {
    const value = parsePlist(
      `<plist version="1.0"><!-- note --><dict><key>A</key><string>x</string></dict></plist>`,
    );

    expect(value instanceof Map ? value.get("A") : null).toBe("x");
  });

  test("reads a real number", () => {
    const value = parsePlist(
      `<plist version="1.0"><dict><key>A</key><real>1.5</real></dict></plist>`,
    );

    expect(value instanceof Map ? value.get("A") : null).toBe(1.5);
  });

  test.each([
    ["empty text", ""],
    ["no plist element", "<dict></dict>"],
    ["unclosed dict", `<plist version="1.0"><dict><key>A</key>`],
    [
      "a value without a key",
      `<plist version="1.0"><dict><string>x</string></dict></plist>`,
    ],
    ["an unknown element", `<plist version="1.0"><data>AA==</data></plist>`],
    [
      "an unknown entity",
      `<plist version="1.0"><string>&nbsp;</string></plist>`,
    ],
    ["a bad integer", `<plist version="1.0"><integer>x</integer></plist>`],
    ["a bad real", `<plist version="1.0"><real>x</real></plist>`],
    [
      "text outside the plist",
      `<plist version="1.0"><string>a</string></plist>x`,
    ],
    [
      "text where a key is wanted",
      `<plist version="1.0"><dict>x</dict></plist>`,
    ],
    [
      "a mismatched closing tag",
      `<plist version="1.0"><string>a</key></plist>`,
    ],
    ["a string cut off", `<plist version="1.0"><string>`],
    [
      "a string that holds an element",
      `<plist version="1.0"><string><dict/></string></plist>`,
    ],
    ["an empty integer", `<plist version="1.0"><integer></integer></plist>`],
    ["an integer cut off", `<plist version="1.0"><integer>`],
    [
      "an array that holds an unknown element",
      `<plist version="1.0"><array><data/></array></plist>`,
    ],
    [
      "a dict that holds an unknown element",
      `<plist version="1.0"><dict><key>A</key><data/></dict></plist>`,
    ],
    ["a plist that is not closed", `<plist version="1.0"><string>a</string>`],
    [
      "an array closed as a dict",
      `<plist version="1.0"><array><string>a</string></dict></plist>`,
    ],
  ])("gives up on %s", (_case, text) => {
    expect(parsePlist(text)).toBeUndefined();
  });
});

describe("readInstalled", () => {
  test("gives up when ProgramArguments is missing", () => {
    expect(
      readInstalled(
        `<plist version="1.0"><dict><key>Label</key><string>x</string></dict></plist>`,
      ),
    ).toBeUndefined();
  });

  test("gives up on text that is not a plist", () => {
    expect(readInstalled("not xml")).toBeUndefined();
  });

  test("gives up when the top element is not a dict", () => {
    expect(
      readInstalled(`<plist version="1.0"><string>x</string></plist>`),
    ).toBeUndefined();
  });

  test("gives up when an environment value is not a string", () => {
    expect(
      readInstalled(
        `<plist version="1.0"><dict><key>Label</key><string>x</string><key>ProgramArguments</key><array><string>/b</string></array><key>WorkingDirectory</key><string>/r</string><key>EnvironmentVariables</key><dict><key>A</key><true/></dict><key>StandardOutPath</key><string>/l</string></dict></plist>`,
      ),
    ).toBeUndefined();
  });

  test("gives up when a required key has the wrong type", () => {
    expect(
      readInstalled(
        `<plist version="1.0"><dict><key>Label</key><integer>1</integer><key>ProgramArguments</key><array><string>/b</string></array><key>WorkingDirectory</key><string>/r</string><key>EnvironmentVariables</key><dict/><key>StandardOutPath</key><string>/l</string></dict></plist>`,
      ),
    ).toBeUndefined();
  });

  test("gives up when ProgramArguments is not an array", () => {
    expect(
      readInstalled(
        `<plist version="1.0"><dict><key>Label</key><string>x</string><key>ProgramArguments</key><string>/b</string></dict></plist>`,
      ),
    ).toBeUndefined();
  });

  test("gives up when EnvironmentVariables is not a dict", () => {
    expect(
      readInstalled(
        `<plist version="1.0"><dict><key>Label</key><string>x</string><key>ProgramArguments</key><array><string>/b</string></array><key>WorkingDirectory</key><string>/r</string><key>EnvironmentVariables</key><string>x</string><key>StandardOutPath</key><string>/l</string></dict></plist>`,
      ),
    ).toBeUndefined();
  });

  test("gives up when ProgramArguments holds a non-string", () => {
    expect(
      readInstalled(
        `<plist version="1.0"><dict><key>Label</key><string>x</string><key>ProgramArguments</key><array><true/></array><key>WorkingDirectory</key><string>/r</string><key>EnvironmentVariables</key><dict/><key>StandardOutPath</key><string>/l</string></dict></plist>`,
      ),
    ).toBeUndefined();
  });
});

describe("readInstalled with values that look like entities", () => {
  test("reads back text that already has an entity in it", () => {
    const spec = { ...SPEC, workingDirectory: "/Users/example/&lt;&amp;&gt;" };

    expect(readInstalled(renderPlist(spec))?.workingDirectory).toBe(
      "/Users/example/&lt;&amp;&gt;",
    );
  });
});

// 手で書き直された plist(エディタが整えたもの、`plutil` が書き直したもの)を読めること。
function stringOf(text: string): unknown {
  const value = parsePlist(
    `<plist version="1.0"><string>${text}</string></plist>`,
  );
  return value;
}

describe("parsePlist tolerates a hand-edited file", () => {
  test("reads a plist element with extra spaces", () => {
    expect(
      parsePlist(`<plist version="1.0" ><string>a</string></plist >`),
    ).toBe("a");
  });

  test("reads a plist element without a version", () => {
    expect(parsePlist(`<plist><string>a</string></plist>`)).toBe("a");
  });

  test("reads spaces inside plain tags", () => {
    expect(
      parsePlist(
        `<plist version="1.0"><dict ><key >A</key ><true /></dict ></plist>`,
      ),
    ).toEqual(new Map([["A", true]]));
  });

  test("reads a decimal character reference", () => {
    expect(stringOf("&#65;&#26085;")).toBe("A日");
  });

  test("reads a hexadecimal character reference", () => {
    expect(stringOf("&#x41;&#x1F600;")).toBe("A\u{1F600}");
  });

  test("keeps a character reference to an ampersand as text", () => {
    expect(stringOf("&#38;lt;")).toBe("&lt;");
  });

  test.each([
    ["a control character", "&#1;"],
    ["NUL", "&#0;"],
    ["a code point beyond Unicode", "&#x110000;"],
    ["a lone surrogate", "&#xD800;"],
    ["an unknown name", "&nbsp;"],
    ["a bare ampersand", "a & b"],
  ])("gives up on %s", (_case, text) => {
    expect(stringOf(text)).toBeUndefined();
  });

  test("gives up on a tag that has attributes it does not know", () => {
    expect(
      parsePlist(`<plist version="1.0"><string id="1">a</string></plist>`),
    ).toBeUndefined();
  });

  test("reads CDATA as text", () => {
    expect(stringOf("<![CDATA[a<b&c]]>")).toBe("a<b&c");
  });

  test("joins text and CDATA", () => {
    expect(stringOf("x<![CDATA[<y>]]>&amp;z")).toBe("x<y>&z");
  });

  test("reads an empty CDATA as an empty string", () => {
    expect(stringOf("<![CDATA[]]>")).toBe("");
  });

  test("keeps a string that is only a space", () => {
    expect(stringOf(" ")).toBe(" ");
  });

  test("reads a whole hand-edited plist", () => {
    const text = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0" >
  <dict >
    <!-- edited by hand -->
    <key>Label</key><string>afk-factory.server</string>
    <key>ProgramArguments</key>
    <array >
      <string><![CDATA[/Users/example/My Tools/bun]]></string >
      <string>src/server/main.ts</string>
    </array>
    <key>WorkingDirectory</key><string>/Users/example/&#97;fk</string>
    <key>EnvironmentVariables</key>
    <dict><key>PORT</key><string>23999</string></dict>
    <key>StandardOutPath</key><string>/Users/example/server.log</string>
  </dict>
</plist>`;

    expect(readInstalled(text)).toEqual({
      label: "afk-factory.server",
      programArguments: ["/Users/example/My Tools/bun", "src/server/main.ts"],
      workingDirectory: "/Users/example/afk",
      environment: { PORT: "23999" },
      logPath: "/Users/example/server.log",
    });
  });

  test("gives up without throwing on a file that is something else", () => {
    expect(readInstalled("\u0000\u0001 binary \ufffe")).toBeUndefined();
  });
});
