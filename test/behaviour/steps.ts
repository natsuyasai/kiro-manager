// 手順の文と、その動かし方を結び付ける。Nodeのテストと、ブラウザーで動く画面のテストの両方で使う。
export interface Step {
  text: string;
}
export interface Scenario {
  feature: string;
  name: string;
  tags: string[];
  steps: Step[];
}

/** 文の「{}」にあたる部分が、順に渡る */
export type StepRun<W> = (world: W, ...args: string[]) => unknown;
export type Steps<W> = Record<string, StepRun<W>>;

const escape = (s: string): string => s.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);
const patterns = new Map<string, RegExp>();
/** 同じ動かし方は、何百回も照らし合わせる。1回だけ作る */
function patternOf(key: string): RegExp {
  const known = patterns.get(key);
  if (known !== undefined) return known;
  const made = new RegExp(`^${key.split('{}').map(escape).join('(.+?)')}$`, 'u');
  patterns.set(key, made);
  return made;
}

export interface Match {
  key: string;
  args: string[];
}

/** 文に合う動かし方を探す。1つに決まらなければ、文か動かし方のどちらかが間違っている */
export function matchStep(text: string, keys: readonly string[]): Match {
  const hits = keys.flatMap((key) => {
    const m = patternOf(key).exec(text);
    return m === null ? [] : [{ key, args: m.slice(1) }];
  });
  const [hit] = hits;
  if (hit === undefined) throw new Error(`動かし方のない手順です: ${text}`);
  if (hits.length > 1)
    throw new Error(
      `動かし方が1つに決まりません: ${text}（${hits.map((h) => h.key).join(' / ')}）`,
    );
  return hit;
}

/** シナリオの手順を、上から順に動かす。失敗したら、どの手順かを添える */
export async function play<W>(scenario: Scenario, steps: Steps<W>, world: W): Promise<void> {
  const keys = Object.keys(steps);
  const plan = scenario.steps.map((s) => ({ ...s, ...matchStep(s.text, keys) }));
  for (const [i, { text, key, args }] of plan.entries()) {
    try {
      await steps[key]?.(world, ...args);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`手順${i + 1}「${text}」で失敗しました。\n${why}`, { cause: e });
    }
  }
}
