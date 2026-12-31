// 続きの作業を中止した時に、マージ待ちだった前の作業が戻ること。
import path from 'node:path';
import { expect, test } from 'vitest';
import { Core } from '../../src/server/common/core.ts';
import type { ManagerOptions } from '../../src/server/common/core.ts';
import { Store } from '../../src/server/common/store.ts';
import type { Parts } from '../../src/server/parts.ts';
import { Starts } from '../../src/server/sessions/starts.ts';
import type { Area, Place, Project, Task } from '../../src/shared/types.ts';
import { tempDir } from '../support/places.ts';

function world(): { core: Core; starts: Starts; told: string[] } {
  const data = tempDir('km-continued-');
  const store = new Store(path.join(data, 'ledger.sqlite'));
  const core = new Core({ store, data } as ManagerOptions);
  const told: string[] = [];
  const parts = {
    core,
    jobs: { agreement: () => null },
    plans: { adopt: () => undefined },
    // 本物と同じ順に、使うフォルダを決めた後で、利用者が直した題名を入れる
    queue: {
      add: (t: Task, _: string, change: Partial<Task> = {}) =>
        core.setTask(t, { ...change, state: 'queued' }),
    },
    actors: { stopActor: async () => await Promise.resolve() },
    main: { report: (_: Task, text: string) => told.push(text) },
    checks: { inspect: async () => await Promise.resolve() },
  } as unknown as Parts;
  const starts = new Starts(parts);
  store.put('project', { id: 'j1', name: 'P', dir: data } as Project);
  store.put('place', { id: 'l1', project: 'j1', name: 'api', dir: data, git: {} } as Place);
  store.put('area', {
    id: 'w1',
    project: 'j1',
    place: 'l1',
    mode: 'worktree',
    gone: false,
  } as Area);
  return { core, starts, told };
}

const task = (starts: Starts, core: Core, title: string, after: string | null): Task =>
  starts.newTask(core.projectOf('j1'), {
    place: 'l1',
    look: null,
    kind: 'work',
    title,
    goal: 'する',
    done: '終わる',
    after,
  });

test('題名を直して始めた続きの作業を中止すると、前の作業はマージ待ちに戻る', async () => {
  const { core, starts } = world();
  const old = task(starts, core, '前の作業', null);
  core.setTask(old, { state: 'ready', led: true, area: 'w1', begun: true });
  const next = task(starts, core, '続き', old.id);
  await starts.approveStart({
    id: next.id,
    title: '直した題名',
    goal: 'する',
    done: '終わる',
    place: null,
  });
  expect(core.taskOf(old.id)).toMatchObject({
    state: 'done',
    merged: '続きの作業「直した題名」と一緒にマージします',
  });
  starts.dropTask({ id: next.id });
  expect(core.taskOf(old.id)).toMatchObject({ state: 'ready', merged: '' });
  // 不要なデータの削除は、終わっていない作業が使う作業用コピーを消さない（areas.ts cleanup）
  expect(core.store.all('task', (t) => t.area === 'w1' && t.state === 'ready')).toHaveLength(1);
});
