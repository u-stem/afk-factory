import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/client/components/ui/select";
import {
  scopeChangeHandler,
  type ScopeOption,
  scopeOptionKey,
} from "@/client/features/stats/lib/stats-scope";

/**
 * 統計を絞り込む、プロダクトとリポジトリの選択欄。選択肢のない欄は出さない。
 *
 * 並べ方は、置く側が決める。広い幅では上の帯に、スマホの幅では見出しの下に置く。
 * 長い名前は、末尾を省く。幅の上限は、サイドバーを開いたいちばん狭い帯でも、期間の欄まで収まる長さにする。
 * 選んだ値は、URL に結ばれる(呼ぶ側が行う)。
 *
 * @param props.products プロダクトの選択肢(`productOptions`)。
 * @param props.repositories リポジトリの選択肢(`repositoryOptions`)。
 * @param props.product 選んであるプロダクトの値。undefined は絞らない。
 * @param props.repository 選んであるリポジトリ。undefined は絞らない。
 */
export function ScopeSelects({
  products,
  repositories,
  product,
  repository,
  onChangeProduct,
  onChangeRepository,
}: {
  products: readonly ScopeOption[];
  repositories: readonly ScopeOption[];
  product: string | undefined;
  repository: string | undefined;
  onChangeProduct: (product: string | undefined) => void;
  onChangeRepository: (repository: string | undefined) => void;
}) {
  return (
    <>
      <ScopeSelect
        name="プロダクト"
        options={products}
        value={product}
        onChange={onChangeProduct}
      />
      <ScopeSelect
        name="リポジトリ"
        options={repositories}
        value={repository}
        onChange={onChangeRepository}
      />
    </>
  );
}

function ScopeSelect({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: readonly ScopeOption[];
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  if (options.length === 0) return null;
  return (
    <Select
      value={scopeOptionKey(value)}
      onValueChange={scopeChangeHandler(options, onChange)}
    >
      <SelectTrigger
        size="sm"
        aria-label={name}
        className="max-w-full text-note md:max-w-36 lg:max-w-48"
      >
        <SelectValue>
          <span className="truncate">
            {options.find((option) => option.value === value)?.label}
          </span>
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="end" className="max-w-[calc(100vw-1rem)]">
        {options.map((option) => (
          <SelectItem
            key={scopeOptionKey(option.value)}
            value={scopeOptionKey(option.value)}
            className="text-note wrap-anywhere"
          >
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
