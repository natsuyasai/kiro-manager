// 「ターミナルの画面」のシナリオの手順。
import { expect, screen, userEvent, waitFor, within } from 'storybook/test';
import { calls } from '../../support/fixtures.tsx';
import type { Steps } from '../steps.ts';
import { openTerm } from './screen-world.tsx';
import type { ScreenWorld } from './screen-world.tsx';

const SLOW = { timeout: 6000 };
const pane = (): HTMLElement => {
  const e = document.querySelector<HTMLElement>('.pane');
  if (e === null) throw new Error('詳細がありません');
  return e;
};
/** ターミナルの行。文字の間の空白は、位置を合わせるための別の空白になることがある */
const rows = (): string =>
  [...document.querySelectorAll('.term-box .xterm-rows > div')]
    .map((e) => e.textContent.replaceAll('\u00A0', ' '))
    .join('\n');
const input = async (): Promise<HTMLElement> =>
  await screen.findByRole('textbox', { name: /^ターミナルの入力/ }, SLOW);
const sent = (op: string): unknown[] =>
  calls.mock.calls.filter(([o]) => o === op).map(([, args]) => args);
const typed = (): string =>
  sent('typeTerm')
    .map((a) => (a as { text: string }).text)
    .join('');
const shows = async (text: string): Promise<void> =>
  await waitFor(() => {
    // 幅で折り返すので、行の切れ目は無視する
    if (!rows().replaceAll('\n', '').includes(text))
      throw new Error(`ターミナルに「${text}」が出ていません: ${rows()}`);
  }, SLOW);
/** 本物のキーと同じくkeyCodeを付ける。ターミナルの部品はkeyCodeで見分けるが、userEventは付けない */
const pressCtrl = (at: HTMLElement, key: string): void => {
  const letter = key.toUpperCase();
  at.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      code: `Key${letter}`,
      keyCode: letter.charCodeAt(0),
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    }),
  );
};
const showTerms = async (): Promise<void> =>
  await userEvent.click(
    await within(pane()).findByRole('button', { name: /^ターミナル( \d+つ)?$/ }, SLOW),
  );
const openAt = async (w: ScreenWorld, name: string): Promise<void> => {
  const place = (await w.client.view('j1')).places.find((p) => p.name === name);
  openTerm(w.client, { project: 'j1', place: place?.id ?? null, shell: null });
};

export const terminalSteps: Steps<ScreenWorld> = {
  '「{}」のターミナルを開いている': async (w, name) => {
    await openAt(w, name);
    await showTerms();
    await shows('PS C:');
  },
  'もう1つ、「{}」のターミナルを開いている': openAt,
  'ターミナルを開くと、「{}」と断られる': (w, why) => {
    w.noTerm = why;
  },
  '開くフォルダに、「{}」が並ぶ': async (w, names) => {
    const options = within(await w.canvas.findByLabelText('開くフォルダ')).getAllByRole('option');
    await expect(options.map((o) => o.textContent)).toEqual(names.split('、'));
  },
  '開くフォルダで「{}」を選ぶ': async (w, name) =>
    await userEvent.selectOptions(await w.canvas.findByLabelText('開くフォルダ'), name),
  '「{}」のターミナルを開くことが、アプリに伝わる': async (w, name) => {
    const place = (await w.client.view('j1')).places.find((p) => p.name === name);
    await waitFor(
      () => expect(sent('openTerm')).toMatchObject([{ project: 'j1', place: place?.id }]),
      SLOW,
    );
  },
  'シェルに、「{}」が並び、「{}」が選んである': async (w, names, now) => {
    const at = await w.canvas.findByLabelText('シェル');
    const options = within(at).getAllByRole('option');
    await expect(options.map((o) => o.textContent)).toEqual(names.split('、'));
    await expect(at).toHaveValue(now);
  },
  'シェルで「{}」を選ぶ': async (w, name) =>
    await userEvent.selectOptions(await w.canvas.findByLabelText('シェル'), name),
  'シェルは、「{}」が選んである': async (w, name) =>
    await expect(await w.canvas.findByLabelText('シェル')).toHaveValue(name),
  '「{}」で開くことが、アプリに伝わる': async (_w, shell) =>
    await waitFor(
      () => expect(sent('openTerm')).toEqual([{ project: 'j1', place: null, shell }]),
      SLOW,
    ),
  'ターミナルに、「{}」と出ている': async (_w, text) => await shows(text),
  'ターミナルに「{}」と打ち、Enterを押す': async (_w, text) => {
    (await input()).focus();
    await userEvent.keyboard(`${text}{Enter}`);
  },
  'ターミナルに「{}」とEnterが、アプリに順に伝わる': async (_w, text) =>
    await waitFor(() => expect(typed()).toBe(`${text}\r`), SLOW),
  'ターミナルのコマンドが、緑と、細かく指定した色の文字を出す': (w) =>
    w.client.prints(
      'n1',
      '\r\n\u001B[32m合格\u001B[0m \u001B[38;2;255;128;0m細かい色\u001B[0m\r\n',
    ),
  'ターミナルの「{}」と「{}」に、色が付いている': async (_w, ...texts) => {
    for (const text of texts) {
      await shows(text);
      const span = [...document.querySelectorAll('.term-box .xterm-rows span')].find((e) =>
        e.textContent.includes(text[0] ?? ''),
      );
      if (span === undefined) throw new Error(`「${text}」がありません`);
      const base = getComputedStyle(span.parentElement ?? span).color;
      await expect(getComputedStyle(span).color).not.toBe(base);
    }
  },
  'ターミナルは、このアプリが止めているCSSの書き方を使っていない': async () => {
    const box = document.querySelector('.term-box');
    await expect(box?.querySelectorAll('style')).toHaveLength(0);
    // style属性に直接書くと「color:#ff8000;」のまま、要素のstyleに入れると「color: rgb(…);」になる
    const written = [...(box?.querySelectorAll('.xterm-rows span[style]') ?? [])]
      .map((e) => e.getAttribute('style') ?? '')
      .filter((s) => s.includes('color'));
    await expect(written.length).toBeGreaterThan(0);
    for (const s of written) await expect(s).toContain('color: rgb');
  },
  '詳細の広さに合う大きさが、アプリに伝わる': async () =>
    await waitFor(() => {
      const size = sent('resizeTerm').at(-1) as { cols: number; rows: number } | undefined;
      void expect(size?.cols ?? 0).toBeGreaterThan(30);
      void expect(size?.rows ?? 0).toBeGreaterThan(10);
    }, SLOW),
  'ターミナルを選んで、Ctrl+BとCtrl+Kを押す': async () => {
    const at = await input();
    at.focus();
    pressCtrl(at, 'b');
    pressCtrl(at, 'k');
  },
  検索の窓は出ていない: async () => await expect(document.querySelector('dialog[open]')).toBeNull(),
  'Ctrl+BとCtrl+Kが、ターミナルに伝わる': async () =>
    await waitFor(() => expect(typed()).toBe('\u0002\u000B'), SLOW),
  'ターミナルを選んで、Shift+F6を押す': async () => {
    (await input()).focus();
    await userEvent.keyboard('{Shift>}{F6}{/Shift}');
  },
  'キーボードの位置は、ターミナルの外にある': async () =>
    await waitFor(() => {
      const at = document.activeElement;
      if (at === null || at === document.body || at.closest('.term-box') !== null)
        throw new Error('ターミナルから出ていません');
    }, SLOW),
  'ツリーで、ワークスペース「{}」を選んでいる': async (w, name) =>
    await userEvent.click(
      await w.canvas.findByRole('treeitem', { name: new RegExp(`^${name}`) }, SLOW),
    ),
  'ターミナル「{}」に切り替える': async (w, name) =>
    await userEvent.click(await w.canvas.findByRole('button', { name }, SLOW)),
  '2つ目のターミナルを閉じることが、アプリに伝わる': async () =>
    await waitFor(() => expect(sent('closeTerm')).toEqual([{ id: 'n2' }]), SLOW),
  'ターミナル「{}」は、一覧にない': async (w, name) =>
    await waitFor(() => expect(w.canvas.queryByRole('button', { name })).toBeNull(), SLOW),
  'ターミナルのシェルが、終了コード{}で終わる': (w, code) =>
    w.client.change((v) => ({ ...v, terms: v.terms.map((t) => ({ ...t, over: Number(code) })) })),
  '窓に、「{}」と出ている': async (_w, text) =>
    await expect(await screen.findByRole('dialog')).toHaveTextContent(text),
};
