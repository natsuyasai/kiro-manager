// features/ の @画面 のシナリオを、Storybookの見本にする。見本を開くと、手順が上から順に動く。
import { useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';
import { within } from 'storybook/test';
import { scenarios } from 'virtual:features';
import { App } from '../../../src/ui/App.tsx';
import { NotifierContext } from '../../../src/ui/browser/notifier.ts';
import { ShellContext } from '../../../src/ui/browser/shell.ts';
import { ClientContext } from '../../../src/ui/common/client.ts';
import { play } from '../steps.ts';
import { ScreenWorld } from './screen-world.tsx';
import { screenSteps } from './screen.steps.tsx';

const VIEWPORTS: Record<string, string> = {
  '@狭い画面': 'mobile1',
  '@低い窓': 'low',
  '@高い窓': 'tall',
  '@小さい画面': 'laptop',
  '@とても低い窓': 'tiny',
};

let world = new ScreenWorld();

/** 画面の全体。読み込み直す手順では、画面だけを作り直す。アプリの代わりは、そのまま続く */
function Screen(): ReactElement {
  const loads = useSyncExternalStore(world.onReload, world.loads);
  return (
    <ShellContext value={world.shell}>
      <NotifierContext value={world.notifier}>
        <ClientContext value={world.client}>
          <App key={loads} />
        </ClientContext>
      </NotifierContext>
    </ShellContext>
  );
}

export const meta = {
  render: (): ReactElement => <Screen />,
  beforeEach: (): void => {
    // 前の見本の書きかけの文と、選んだシェルを、次に持ち込まない
    sessionStorage.clear();
    localStorage.removeItem('kiro-manager-shell');
    world = new ScreenWorld();
  },
};

export interface ScenarioStory {
  globals: { viewport?: { value: string; isRotated: boolean } };
  play: (context: { canvasElement: HTMLElement }) => Promise<void>;
}

/** 名前の合うシナリオがなければ、ここで失敗する */
export function scenario(feature: string, name: string): ScenarioStory {
  const found = scenarios.find((s) => s.feature === feature && s.name === name);
  if (found === undefined) throw new Error(`シナリオがありません: ${feature}: ${name}`);
  const size = found.tags.map((t) => VIEWPORTS[t]).find((v) => v !== undefined);
  return {
    globals: size === undefined ? {} : { viewport: { value: size, isRotated: false } },
    play: async ({ canvasElement }) => {
      world.canvas = within(canvasElement);
      await play(found, screenSteps, world);
    },
  };
}
