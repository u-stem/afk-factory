import type { LaunchCallsView } from "@/client/features/work-items/lib/launch-calls";

const TEXT_CLASS_NAME =
  "font-normal whitespace-nowrap text-muted-foreground" as const;

/**
 * 作業ログの起動の見出しに添える、その起動が使ったモデルと、実際に使われた effort。
 *
 * モデルは作業ごとに選べるので、どの工程がどのモデルで動いたかを、費用と同じ行で読めるようにする。
 * モデルと effort を別の要素にし、折り返す箱(`SectionHeader`)に並べる。幅が足りないときは、effort が先に、次にモデルが、まるごと消える。途中では切らない。
 * 名前は、エージェントの実行が送ったものなので、文字としてだけ出す。
 *
 * @param model モデルの名前と effort(`launchCallsViewOf` の `model`)。
 */
export function LaunchModel({
  model,
}: {
  model: NonNullable<LaunchCallsView["model"]>;
}) {
  return (
    <>
      <span className={TEXT_CLASS_NAME}>{model.name}</span>
      {model.effort !== null && (
        // 要素の先頭の空白は消えるので、「·」の前は、消えない空白(U+00A0)にする。
        <span className={TEXT_CLASS_NAME}>
          {"\u00a0· "}effort {model.effort}
        </span>
      )}
    </>
  );
}
