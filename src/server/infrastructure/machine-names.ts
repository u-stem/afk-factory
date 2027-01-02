// 利用者の本名と、コンピューターの名前を答えるコマンド。macOS にだけある。
const PERSON = ["/usr/bin/id", "-F"];
const COMPUTERS = [
  ["/usr/sbin/scutil", "--get", "ComputerName"],
  ["/usr/sbin/scutil", "--get", "LocalHostName"],
  // 上の2つとは別に設定した名前か、ネットワークが付けた名前を答えることがある。
  ["/bin/hostname"],
];

// コマンドの出力の1行。動かせないか、失敗すれば空文字。
function lineOf(argv: readonly string[]): string {
  try {
    const result = Bun.spawnSync([...argv]);
    return result.success ? result.stdout.toString().trim() : "";
  } catch {
    return "";
  }
}

/**
 * 利用者の本名と、この Mac の名前を読む。
 *
 * エージェントが動かすコマンドも、同じものを読める。囲いでは閉じられないので、GitHub に書く文から隠すために使う(`localNamesOf`)。
 *
 * @param commands 名前を答えるコマンド。省くと macOS のもので、テストだけが替える。
 * @returns `person` は本名、`computers` はコンピューターの名前。読めないものは空文字。
 */
export function readMachineNames(
  commands: {
    readonly person: readonly string[];
    readonly computers: readonly (readonly string[])[];
  } = { person: PERSON, computers: COMPUTERS },
): { readonly person: string; readonly computers: readonly string[] } {
  return {
    person: lineOf(commands.person),
    computers: commands.computers.map(lineOf),
  };
}
