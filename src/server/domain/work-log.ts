import { STRUCTURED_OUTPUT_TOOL } from "@/server/domain/agent-tools";
import { isOneOf } from "@/server/domain/is-one-of";
import { isRunPhase, type RunPhase } from "@/server/domain/run";
import {
  stripInvisibleCharacters,
  truncateText,
} from "@/server/domain/untrusted-text";
import {
  commandDescriptionOf,
  summarizeToolInput,
  TOOL_NAME,
  type ToolSummary,
} from "@/server/domain/work-log-summary";

/** 答えを書かせる起動(修正の実行の、依頼の中身ごとの答え)の、起動の名前。実行の段階ではない。 */
export const REPLYING_LAUNCH = "replying";

/** PR を作る前に、新しいセッションで差分をレビューさせる起動(`pre_review` の役割のセッション)の、起動の名前。実行の段階ではない。 */
export const PRE_REVIEWING_LAUNCH = "pre_reviewing";

/** PR の本文の主張を、新しいセッションで記録と照らさせる起動(`claim_check` の役割のセッション)の、起動の名前。実行の段階ではない。 */
export const CLAIM_CHECKING_LAUNCH = "claim_checking";

/** 設計を、新しいセッションで反証させる起動(`design_refutation` の役割のセッション)の、起動の名前。実行の段階ではない。段階は設計のままで、設計を書かせる起動と見分けるために持つ。 */
export const REFUTING_DESIGN_LAUNCH = "refuting_design";

/** PR 前のレビューの指摘を直させる起動(主のセッションの続き)の、起動の名前。実行の段階ではない。段階は PR のままで、PR の文を書かせる起動と見分けるために持つ。 */
export const FIXING_FINDINGS_LAUNCH = "fixing_findings";

/** 設計に添える画面の見本を書かせる起動(設計の役割のセッションの続き)の、起動の名前。実行の段階ではない。段階は設計のままで、設計を書かせる起動と、費用を分けて数えるために持つ。 */
export const DRAWING_MOCKUP_LAUNCH = "drawing_mockup";

// 実行の段階でない、起動の名前のすべて。ここに足すと、型と型ガードが合わせて変わり、画面の名前(`src/shared/launch-label.ts`)の足し忘れが型検査で落ちる。
const NAMED_LAUNCHES = [
  REPLYING_LAUNCH,
  PRE_REVIEWING_LAUNCH,
  CLAIM_CHECKING_LAUNCH,
  REFUTING_DESIGN_LAUNCH,
  FIXING_FINDINGS_LAUNCH,
  DRAWING_MOCKUP_LAUNCH,
] as const;

/**
 * 起動の名前。作業ログの区切りの見出しになる。
 *
 * 起動した時点の実行の段階か、実行の段階を持たない起動の名前(`NAMED_LAUNCHES`)である。
 * 要件と設計の起動(`requirements` と `design` の役割のセッション)は、実行の段階が要件(`defining_requirements`)と設計(`designing`)なので、その段階の名前を使う。
 * 実行の段階の並び(`RUN_PHASES`)は、状況のタブと `afkctl show` の段階の行の元である。
 * 何のための起動かを、段階が言えないときだけ、段階でない名前を足す。
 */
export type LaunchLabel = RunPhase | (typeof NAMED_LAUNCHES)[number];

/**
 * 値が `LaunchLabel` かを答える。
 *
 * @param value 起動の印から読んだ文字列。
 */
export function isLaunchLabel(value: string): value is LaunchLabel {
  return isOneOf(NAMED_LAUNCHES, value) || isRunPhase(value);
}

/**
 * エージェントの出力(`agent.jsonl`)の1行から読んだ、作業ログの素材。
 *
 * 文はどれも、エージェントかリポジトリが書いたもので、整える前の値である。
 * `at` は ISO 8601 の文字列で、読めなければ null。`nested` は、サブエージェントの中で出た行か。
 * `entryId` は、件の鍵である(`WorkLogEntry` の `id`)。
 */
export type WorkLogLine =
  | {
      readonly kind: "launch";
      readonly entryId: string;
      readonly at: string | null;
      /** 起動の名前。ファクトリーが書いた印がなければ、知らない名前の印でも null。 */
      readonly label: LaunchLabel | null;
      /** ファクトリーが書いた起動の印の行か。エージェントの `system/init` の行なら false。 */
      readonly marked: boolean;
      /** `system/init` が知らせた claude の版。印の行と、版を知らせなかった行と、版の形でない値は null。 */
      readonly claudeCodeVersion: string | null;
      /** 印が持つ起動の鍵。印のない行と、鍵を持たない印と、鍵の形でない値は null。 */
      readonly launchKey: string | null;
    }
  | {
      readonly kind: "text" | "thinking";
      readonly entryId: string;
      readonly at: string | null;
      readonly text: string;
      readonly nested: boolean;
    }
  | {
      readonly kind: "tool_use";
      readonly entryId: string;
      readonly at: string | null;
      readonly id: string;
      readonly name: string;
      readonly input: unknown;
      /** この呼び出しをしたサブエージェントを起こした、道具の呼び出しの ID。主のエージェントの呼び出しなら null。 */
      readonly parentId: string | null;
    }
  | {
      readonly kind: "tool_result";
      /** 結ぶ相手の `tool_use` の ID。 */
      readonly id: string;
      /** 文字列か、項目の並び。並びの項目は、文の項目の文と、それ以外の種類の項目(null)である。 */
      readonly content: string | readonly (string | null)[];
      readonly error: boolean;
    }
  | {
      readonly kind: "end";
      readonly entryId: string;
      readonly at: string | null;
      readonly ok: boolean;
    };

/**
 * 道具の結果。
 *
 * `tail` が null でなければ、長い結果の真ん中を省いている。`head` が先頭で、`tail` が末尾である。
 * `nonText` は、文でない項目(画像など)を省いたか。
 * 省いたことを示す文は、信頼しない文に混ぜないため、ここには書かず、画面が区切りの外に書く。
 * `recovered` は、エラーの結果の後に、エージェントが立て直して先へ進んだか。エラーでない結果では false。決まりは `markRecovered` にある。
 */
type WorkLogToolResult = {
  readonly head: string;
  readonly tail: string | null;
  readonly error: boolean;
  readonly recovered: boolean;
  readonly nonText: boolean;
};

/**
 * 作業ログの1件。ファイルの順に並ぶ。時刻は ISO 8601 の文字列で、読めなければ null。
 *
 * `id` は、件の鍵である。出力のファイルの中の、件の元の行の絶対の位置(バイト)と、行の中の項目の位置を、`:` でつないだ不透明な文字列にする。
 * ファイルは足されるだけなので、読む範囲の先頭が動いても、同じ件は同じ `id` を持つ。道具の件は、結果ではなく、呼び出しの行の位置を使う。
 */
export type WorkLogEntry =
  | {
      readonly kind: "launch";
      readonly id: string;
      readonly at: string | null;
      /** 起動の名前。名前を知らない起動(印を書く前の出力)は null。 */
      readonly label: LaunchLabel | null;
      /** 起動した claude の版。印の直後の `system/init` が知らせたもの。起動が始まらなかったときと、版を知らせなかったときは null。 */
      readonly claudeCodeVersion: string | null;
      /**
       * 起動の鍵。モデルの呼び出しの記録と結ぶために、読み出しのユースケースだけが使う。画面には渡さない。
       * 印が持っていたものである。エージェントが書き換えられる値なので、実行の外の記録は、この鍵では返さない。
       */
      readonly launchKey: string | null;
    }
  | {
      readonly kind: "text" | "thinking";
      readonly id: string;
      readonly at: string | null;
      readonly text: string;
      /** 長いので、末尾を省いたか。 */
      readonly cut: boolean;
      readonly nested: boolean;
    }
  | {
      readonly kind: "tool";
      readonly id: string;
      readonly at: string | null;
      /** 道具の名前。決まった形でないときは null で、画面が、読めないことを区切りの外に書く。 */
      readonly name: string | null;
      /** 行に出す1行の要約。入力から要約にできる文がなければ null。 */
      readonly summary: ToolSummary | null;
      /** コマンドに、エージェントが付けた1行の説明。動かしたものと違うことも書ける。コマンドでないときと、説明がないときは null。 */
      readonly description: string | null;
      readonly input: string;
      readonly inputCut: boolean;
      /** 結果がまだないか、結果を待つ前に起動が止まったときは null。 */
      readonly result: WorkLogToolResult | null;
      readonly nested: boolean;
    }
  | {
      readonly kind: "end";
      readonly id: string;
      readonly at: string | null;
      readonly ok: boolean;
    };

// 長さの上限。コードポイントの数で数える。
const TEXT_MAX = 8000;
const INPUT_MAX = 2000;
const RESULT_MAX = 4000;
// 長い結果は、先頭と末尾を残す。コマンドの出力は、末尾にエラーが出るため、末尾を多く残す。
const RESULT_HEAD = 1000;
const RESULT_TAIL = 3000;

export type LaunchEntry = Extract<WorkLogEntry, { kind: "launch" }>;
type ToolEntry = Extract<WorkLogEntry, { kind: "tool" }>;
// 印の直後の `system/init` が届いたときに、同じ件へ版を書き込むための、書ける形。
type PendingLaunch = { -readonly [Key in keyof LaunchEntry]: LaunchEntry[Key] };
// 結果が届いたときに、同じ項目へ書き込むための、書ける形。
type PendingTool = { -readonly [Key in keyof ToolEntry]: ToolEntry[Key] };
// 結果を待つ呼び出し。`order` は、呼び出しの素材の位置。
type WaitingCall = {
  readonly entry: PendingTool;
  readonly order: number;
  readonly parentId: string | null;
  readonly submits: boolean;
};
// まだ立て直していないエラー。`order` は、エラーの結果の素材の位置。
type OpenFailure = {
  readonly entry: PendingTool;
  readonly result: WorkLogToolResult;
  readonly order: number;
  readonly parentId: string | null;
  readonly submits: boolean;
};

/**
 * 作業ログの素材を、画面に見せる件の並びにする。
 *
 * 道具の呼び出し(`tool_use`)は、同じ起動の中で、その ID を指す結果(`tool_result`)と結ぶ。
 * 結果がまだない呼び出しは、結果を null にする。呼び出しのない結果は捨てる。
 * エラーの結果には、同じ起動の中で、後から立て直したかを持たせる(`markRecovered`)。
 * 文は、見えない文字を除き、長いものは決まった長さに切る。切ったことは、件のフラグで知らせる。
 * 空の文(`text`、`thinking`)は捨てる。
 * 起動は、ファクトリーが書いた起動の印(`marked`)か、印のない `system/init` から始まる。印の直後の `system/init` は、別の起動にしない。
 * 起動の件の時刻と鍵は、印の行のものを使う。版は、印の直後の `system/init` のものを使う。その行が来るまでは null で、後から足される。
 * 読む範囲の先頭が、印と `system/init` の間にあるときは、印の行を読まないので、その `system/init` が、版を持つ起動の件になる。
 *
 * @param lines ファイルの順に並べた素材。
 * @returns ファイルの順に並べた件。
 */
export function buildWorkLog(
  lines: readonly WorkLogLine[],
): readonly WorkLogEntry[] {
  const entries: WorkLogEntry[] = [];
  // 結果を待つ呼び出し。起動が変わると、待っていた呼び出しは、結果を持たないまま終わる。
  let waiting = new Map<string, WaitingCall>();
  // 同じ起動の中の、まだ立て直していないエラー。
  let failures: readonly OpenFailure[] = [];
  // 直前の行が、ファクトリーが書いた起動の印なら、その件。印の直後の `system/init` は、同じ起動の始まりなので、別の起動にしない。版だけをその件へ足す。
  let afterMarker: PendingLaunch | null = null;
  for (const [order, line] of lines.entries()) {
    const marker = afterMarker;
    afterMarker = null;
    switch (line.kind) {
      case "launch": {
        if (!line.marked && marker !== null) {
          marker.claudeCodeVersion = line.claudeCodeVersion;
          break;
        }
        waiting = new Map();
        failures = [];
        const entry: PendingLaunch = {
          kind: "launch",
          id: line.entryId,
          at: line.at,
          label: line.label,
          claudeCodeVersion: line.claudeCodeVersion,
          launchKey: line.launchKey,
        };
        entries.push(entry);
        if (line.marked) afterMarker = entry;
        break;
      }
      case "text":
      case "thinking": {
        const text = stripInvisibleCharacters(line.text);
        if (text.trim() === "") break;
        const cut = truncateText(text, TEXT_MAX, "start");
        entries.push({
          kind: line.kind,
          id: line.entryId,
          at: line.at,
          text: cut.text,
          cut: cut.truncated,
          nested: line.nested,
        });
        break;
      }
      case "tool_use": {
        const input = truncateText(
          stripInvisibleCharacters(inputText(line.input)),
          INPUT_MAX,
          "start",
        );
        const entry: PendingTool = {
          kind: "tool",
          id: line.entryId,
          at: line.at,
          name: TOOL_NAME.test(line.name) ? line.name : null,
          summary: summarizeToolInput(line.name, line.input),
          description: commandDescriptionOf(line.name, line.input),
          input: input.text,
          inputCut: input.truncated,
          result: null,
          nested: line.parentId !== null,
        };
        entries.push(entry);
        waiting.set(line.id, {
          entry,
          order,
          parentId: line.parentId,
          submits: line.name === STRUCTURED_OUTPUT_TOOL,
        });
        break;
      }
      case "tool_result": {
        const call = waiting.get(line.id);
        if (call === undefined) break;
        waiting.delete(line.id);
        const result = shapeResult(line.content, line.error);
        call.entry.result = result;
        failures = line.error
          ? [...failures, { ...call, result, order }]
          : markRecovered(failures, call);
        break;
      }
      case "end":
        // 答えを出す道具の最後の呼び出しには、結果が続かないことがある(`read-audit.ts` の `NO_RESULT_TOOLS`)。正常に終わったら、成功とみなす。
        if (line.ok) {
          for (const call of waiting.values()) {
            if (call.submits) failures = markRecovered(failures, call);
          }
        }
        entries.push({
          kind: "end",
          id: line.entryId,
          at: line.at,
          ok: line.ok,
        });
        break;
    }
  }
  return entries;
}

/**
 * 成功した呼び出しで立て直したエラーに、印を付ける。
 *
 * エラーの結果を受け取った後に呼んだ道具が成功したら、そのエラーは立て直したとみなす。
 * 同じ道具や同じ入力での打ち直しは、求めない。別の道具で進むことも多く、入力の近さは、記録から確かには決められないため。
 * そのため、直らないまま、関係のない道具が成功したエラーも、立て直したとみなす。この見落としは、受け入れる(`docs/ui/detail.md` の「作業ログのタブ」)。
 * - 並べて呼んだ道具の成功は、数えない。エラーを見る前の呼び出しで、エラーの後に進んだ証拠にならない
 * - 別のサブエージェントの成功は、数えない。同じエージェントか、主のエージェントの成功だけを数える
 * - 答えを出す道具の成功は、ほかの道具のエラーの立て直しに数えない。立て直せなくても、答えは出すため
 *
 * @param failures まだ立て直していないエラー。
 * @param call 成功した呼び出し。
 * @returns 立て直していないまま残るエラー。
 */
function markRecovered(
  failures: readonly OpenFailure[],
  call: WaitingCall,
): readonly OpenFailure[] {
  return failures.filter((failure) => {
    const recovered =
      call.order > failure.order &&
      (call.parentId === null || call.parentId === failure.parentId) &&
      (!call.submits || failure.submits);
    if (recovered) failure.entry.result = { ...failure.result, recovered };
    return !recovered;
  });
}

// 入力が JSON の物なら、キーごとに `key: value` の行にする。値は、文字列ならそのまま、ほかは1行の JSON にする。
function inputText(input: unknown): string {
  if (typeof input === "object" && input !== null && !Array.isArray(input)) {
    return Object.entries(input)
      .map(([key, value]) => `${key}: ${valueText(value)}`)
      .join("\n");
  }
  return compactJson(input);
}

function valueText(value: unknown): string {
  return typeof value === "string" ? value : compactJson(value);
}

// 値のない入力(`undefined`)は、JSON にできないので、空にする。
function compactJson(value: unknown): string {
  return JSON.stringify(value) ?? "";
}

// 文の項目だけをつなぐ。文でない項目(null)があれば、省いたことを `nonText` で伝える。
function resultText(content: string | readonly (string | null)[]): {
  readonly text: string;
  readonly nonText: boolean;
} {
  if (typeof content === "string") return { text: content, nonText: false };
  const texts = content.filter((part) => part !== null);
  return { text: texts.join("\n"), nonText: texts.length < content.length };
}

function shapeResult(
  content: string | readonly (string | null)[],
  error: boolean,
): WorkLogToolResult {
  const joined = resultText(content);
  const text = stripInvisibleCharacters(joined.text);
  const { nonText } = joined;
  if (!truncateText(text, RESULT_MAX, "start").truncated) {
    return { head: text, tail: null, error, recovered: false, nonText };
  }
  return {
    head: truncateText(text, RESULT_HEAD, "start").text,
    tail: truncateText(text, RESULT_TAIL, "end").text,
    error,
    recovered: false,
    nonText,
  };
}
