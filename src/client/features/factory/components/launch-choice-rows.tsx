import { AnimatePresence } from "motion/react";
import { useId } from "react";

import { HeightReveal } from "@/client/components/height-reveal";
import { Phrases } from "@/client/components/phrases";
import { SettingRow } from "@/client/components/setting-row";
import { LaunchSelect } from "@/client/features/factory/components/launch-select";
import {
  BASE_NOTE,
  EFFORT_OPTIONS,
  type LaunchChoices,
  modelOptions,
  type ModelRow,
  selectValue,
  shownRows,
} from "@/client/features/factory/lib/launch-choice";

type Props = {
  choices: LaunchChoices;
  onChoose: (key: keyof LaunchChoices, raw: string) => void;
};

/**
 * モデルの選択欄を、名前と選択欄の組で縦に並べた一覧。1行に1つの選択欄を置き、名前を左に置く。
 *
 * 名前は、詳細の属性と同じ控えめな字にする。名前の列の幅は固定にする。
 * 基本の一覧と、作業ごとの一覧を、別々の一覧として並べても、選択欄の左端が揃うため。
 * 名前は `<label>` で選択欄に結ぶ。名前の続き(「のモデル」)は、見えずに読み上げだけに残る。
 */
function ModelList({
  rows,
  choices,
  onChoose,
}: Props & { rows: readonly ModelRow[] }) {
  const idBase = useId();
  return (
    <dl className="grid grid-cols-[8.5em_minmax(0,1fr)] items-center gap-x-4 gap-y-3 text-[13px]">
      {rows.map((row) => {
        const id = `${idBase}-${row.key}`;
        return (
          <div key={row.key} className="contents">
            <dt>
              <label htmlFor={id} className="text-muted-foreground">
                {row.label}
                <span className="sr-only">{row.nameSuffix}</span>
              </label>
            </dt>
            <dd className="min-w-0">
              <LaunchSelect
                id={id}
                value={selectValue(choices, row.key)}
                options={modelOptions(row.override)}
                onChoose={(raw) => onChoose(row.key, raw)}
              />
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * 「モデル」の行。基本の選択欄を、いつも1つ出す。
 *
 * 作業ごとの4つの選択欄は、基本を選んでいる間だけ、基本の下に足す。押せない見た目では並べない。
 * 基本は、多くの人が選ぶ1つの選択で、作業ごとの選び方は、その次の段である。
 * 足すときは、箱が高さごと現れ(`HeightReveal`)、下の行を飛ばさない。ページを開いたときは動かさない(`initial={false}`)。
 * 基本の一覧は、足し引きの外にあり、作り直さない。選んだ後も、フォーカスを残すため。
 * 基本が何に使われるかの説明は、作業ごとの選択欄と一緒に出入りする。
 */
function ModelSettingRow({ choices, onChoose }: Props) {
  const titleId = useId();
  const [base, ...overrides] = shownRows(choices);

  return (
    <SettingRow
      labelId={titleId}
      title="モデル"
      description="エージェントを起こすときのモデルです。「指定しない」は、ログインしているアカウントの既定のモデルです。基本を選ぶと、作業ごとにも選べます。実行は、始めたときの選びのまま動きます。"
    >
      <div className="min-w-0">
        {base !== undefined && (
          <ModelList rows={[base]} choices={choices} onChoose={onChoose} />
        )}
        <AnimatePresence initial={false}>
          {overrides.length > 0 && (
            <HeightReveal key="overrides">
              {/* 基本との間の余白は、動く箱の中に持たせる。外に持たせると、畳んだときにも残る。 */}
              <div className="pt-3">
                <ModelList
                  rows={overrides}
                  choices={choices}
                  onChoose={onChoose}
                />
                <p className="mt-3 text-[13px] text-pretty text-muted-foreground">
                  <Phrases text={BASE_NOTE} />
                </p>
              </div>
            </HeightReveal>
          )}
        </AnimatePresence>
      </div>
    </SettingRow>
  );
}

/**
 * 「effort」の行。選択欄は1つで、すべての起動に使う。作業ごとには選べない。
 *
 * 名前は持たず、行の名前を読み上げの名前にする。「レビューの書き方」の行と同じ形である。
 */
function EffortSettingRow({ choices, onChoose }: Props) {
  const titleId = useId();
  return (
    <SettingRow
      labelId={titleId}
      title="effort"
      description="effort は、モデルが考える深さです。「指定しない」は、ログインしているアカウントの既定です。"
    >
      <div className="min-w-0">
        <LaunchSelect
          labelledBy={titleId}
          value={selectValue(choices, "agentEffort")}
          options={EFFORT_OPTIONS}
          onChoose={(raw) => onChoose("agentEffort", raw)}
        />
      </div>
    </SettingRow>
  );
}

/**
 * 起動のモデルと effort の2つの行。
 *
 * 「モデル」の行は、基本を選ぶと、作業ごと(要件と設計、レビュー、PR の本文と回答、不足を確かめる)の選択欄が、基本の下に現れる。
 * 「effort」の行は、選択欄が1つである。
 */
export function LaunchChoiceRows({ choices, onChoose }: Props) {
  return (
    <>
      <ModelSettingRow choices={choices} onChoose={onChoose} />
      <EffortSettingRow choices={choices} onChoose={onChoose} />
    </>
  );
}
