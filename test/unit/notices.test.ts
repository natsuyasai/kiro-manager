import fs from 'node:fs';
import path from 'node:path';
import { test as prop } from '@fast-check/vitest';
import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { bundle, newNotices, seenIn, turnKey } from '../../src/shared/notices.ts';
import type { Notice } from '../../src/shared/notices.ts';
import { STATE_LABEL } from '../../src/shared/states.ts';
import type { ProjectView, TaskState, TreeTask, Turn } from '../../src/shared/types.ts';
import { VERSION } from '../../src/shared/version.ts';

const turn = (o: Partial<Turn> = {}): Turn => ({
  id: 'a1',
  project: 'j1',
  projectName: '店',
  task: 't1',
  kind: 'ask',
  label: '許可待ち',
  title: 'backend: npm publish --token himitsu',
  since: '1',
  ...o,
});
const work = (id: string, state: TaskState, since = '1'): TreeTask => ({
  id,
  project: 'j1',
  title: `${id}の作業`,
  state,
  checking: false,
  since,
  place: 'backend',
  placeId: 'l1',
});
const projects = [{ id: 'j1', name: '店' } as ProjectView];
const seen = (turns: Turn[], tree: TreeTask[]): Parameters<typeof newNotices>[1] => ({
  turns,
  tree,
  projects,
});
const notice = (o: Partial<Notice> = {}): Notice => ({
  key: 'k1',
  project: 'j1',
  projectName: '店',
  task: 't1',
  title: '許可待ち',
  name: '一覧を直す',
  waits: true,
  ...o,
});

const turns = fc.uniqueArray(
  fc.record({ id: fc.constantFrom('a', 'b', 'c'), since: fc.constantFrom('1', '2') }),
  { selector: (t) => t.id },
);
const states = fc.constantFrom(...(Object.keys(STATE_LABEL) as TaskState[]));

test('画面とアプリが比べる版は、package.jsonと同じ', () => {
  const file = path.join(import.meta.dirname, '../../package.json');
  expect(VERSION).toBe((JSON.parse(fs.readFileSync(file, 'utf8')) as { version: string }).version);
});

describe('知らせること', () => {
  prop.prop([turns, states])('同じ様子が続けて届いても、何も知らせない', (list, state) => {
    const v = seen(list.map(turn), [work('t1', state)]);
    expect(newNotices(seenIn(v), v)).toEqual([]);
  });

  prop.prop([turns, turns])('新しく待ち始めたものだけを、1回ずつ知らせる', (before, after) => {
    const [was, is] = [seen(before.map(turn), []), seen(after.map(turn), [])];
    const old = new Set(was.turns.map(turnKey));
    const wanted = is.turns.map(turnKey).filter((k) => !old.has(k));
    expect(newNotices(seenIn(was), is).map((n) => n.key)).toEqual(wanted);
  });

  prop.prop([states, states])('動いていた作業が、自分で完了した時だけ知らせる', (was, is) => {
    const before = seenIn(seen([], [work('t1', was)]));
    const done = is === 'done' && (was === 'running' || was === 'preparing');
    expect(newNotices(before, seen([], [work('t1', is, '2')]))).toEqual(
      done
        ? [
            {
              key: 't1|done|2',
              project: 'j1',
              projectName: '店',
              task: 't1',
              title: '作業の完了',
              name: 't1の作業',
              waits: false,
            },
          ]
        : [],
    );
  });

  test('作業の名前はツリーから取り、コマンドの入った文は使わない', () => {
    const [n] = newNotices(seenIn(seen([], [])), seen([turn()], [work('t1', 'running')]));
    expect(n).toEqual({
      key: 'a1|許可待ち|1',
      project: 'j1',
      projectName: '店',
      task: 't1',
      turn: 'a1',
      title: '許可待ち',
      name: 't1の作業',
      waits: true,
    });
    const [main] = newNotices(seenIn(seen([], [])), seen([turn({ task: null })], []));
    expect(main).toMatchObject({ name: '', task: null });
  });
});

describe('通知の文', () => {
  test('なければ、通知もない', () => {
    expect(bundle([], true)).toBeNull();
  });
  test('1つなら、種類とプロジェクト。頼まれた時だけ、作業の名前も出す', () => {
    expect(bundle([notice()], false)).toEqual({
      tag: 'k1',
      title: '許可待ち',
      body: '店',
      keys: ['k1'],
      open: { project: 'j1', task: 't1' },
    });
    // 同じ依頼元のカードが並んでいても、通知の元になったカードを開ける
    expect(bundle([notice({ turn: 'q2' })], false)?.open).toEqual({
      project: 'j1',
      task: 't1',
      turn: 'q2',
    });
    expect(bundle([notice()], true)?.body).toBe('店: 一覧を直す');
    expect(bundle([notice({ name: '' })], true)?.body).toBe('店');
  });
  test('読むだけの報告は、確認が必要なものに数えない。確認済みにしたら、通知も片づける', () => {
    const done = turn({ id: 'f1', kind: 'finish', task: null, label: '依頼の完了', calm: true });
    const [n] = newNotices(seenIn(seen([], [])), seen([done], []));
    expect(n?.waits).toBe(false);
    expect(bundle(n === undefined ? [] : [n], false)?.keys).toEqual([turnKey(done)]);
    const both = bundle(n === undefined ? [] : [notice(), n], false);
    expect(both).toMatchObject({ title: 'お知らせが2件あります', keys: ['k1', turnKey(done)] });
  });
  test('2つ以上なら1つにまとめ、押すとホームが開く', () => {
    const other = notice({ key: 'k2', projectName: '調べもの' });
    expect(bundle([notice(), other, notice({ key: 'k3' })], true)).toEqual({
      tag: 'many|k1',
      title: '確認が必要なものが3件あります',
      body: '店、調べもの',
      keys: ['k1', 'k2', 'k3'],
      open: null,
    });
  });
  test('完了も入っていれば、答えの済んだ通知として片づけない', () => {
    const done = notice({ key: 'k2', waits: false });
    expect(bundle([notice(), done], false)).toMatchObject({
      title: 'お知らせが2件あります',
      keys: [],
    });
    expect(bundle([done], false)?.keys).toEqual([]);
  });
});
