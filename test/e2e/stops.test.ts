import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, test } from 'vitest';
import { AGENT, git, launch, withTool } from './boot.ts';

describe.concurrent('止まった時と、読めない時', () => {
  test('許可は答えるまで待ち、止めれば許可にならない', async () => {
    await withTool({}, async (x) => {
      await x.ask(0);
      const id = await x.start('agree');
      const a = await x.until((v) => v.asks[0], '許可');
      await sleep(1500);
      expect((await x.view()).asks[0]?.id).toBe(a.id);
      await x.do('stop', { id });
      const t = await x.task(id, 'stopped');
      expect(t.why).toBe('あなたが止めました');
      const v = await x.view();
      expect(v.asks).toEqual([]);
      expect(v.perms.at(-1)?.yes).toBe(false);
      const area = await x.area(id);
      expect(git(area.dir, 'log', '--oneline', `${area.base}..HEAD`)).toBe('');
      expect(git(area.dir, 'status', '--porcelain')).toContain('openapi.json');
      // 止まっている間も、今の変更を見られる。状態は変わらない
      await x.do('recheck', { id });
      const seen = await x.until(
        (w) => w.tasks.find((q) => q.id === id && q.check !== null),
        '変更の一覧',
      );
      expect(seen).toMatchObject({ state: 'stopped' });
      expect(seen.check?.files[0]?.file).toBe('openapi.json');
      const auto = x.auto();
      await x.do('resume', { id });
      await x.task(id, 'agree');
      const order = (await x.view()).msgs.filter((m) => m.to === id).at(-1)?.text ?? '';
      expect(order).toMatch(/途中まで進んだ作業の続き[\s\S]*openapi\.json/);
      auto.stop();
    });
  });

  test('コミットを断ると、進めないと報告して止まる', async () => {
    await withTool({}, async (x) => {
      const auto = x.auto((a) => !/commit/.test(a.command ?? ''));
      await x.ask(0);
      const id = await x.start('agree');
      await x.task(id, 'blocked');
      const area = await x.area(id);
      expect(git(area.dir, 'log', '--oneline', `${area.base}..HEAD`)).toBe('');
      auto.stop();
    });
  });

  test('Kiroが落ちたら止めて理由を出し、勝手にやり直さない', async () => {
    await withTool({ bad: 'crash' }, async (x) => {
      const auto = x.auto();
      await x.ask(0);
      const id = await x.start('agree');
      const t = await x.task(id, 'stopped');
      expect(t.why).toContain('途中で終了');
      const area = await x.area(id);
      expect(fs.existsSync(path.join(area.dir, 'src/途中.txt'))).toBe(true);
      await sleep(400);
      await x.task(id, 'stopped');
      await x.do('resume', { id });
      await x.task(id, 'agree');
      auto.stop();
    });
  });

  test('道具が急に落ちても「停止」で残り、前のKiroを片付ける', async () => {
    const x = await launch({ bad: 'stubborn,orphan' });
    await x.ask(0);
    const id = await x.start('agree');
    await x.until((v) => v.asks[0], '許可');
    await x.kill();
    // 練習は毎回消えるので、記録を見本の場所に移して開き直す
    fs.renameSync(x.data, path.join(x.home, 'sample'));
    const fake = path.join(x.home, 'kiro-cli');
    const lines = [
      '#!/bin/sh',
      '[ "$1" = --version ] && { echo kiro-cli 9.9.9; exit; }',
      `KM_PRACTICE="${x.home}/p-" exec "${process.execPath}" "${AGENT}"`,
    ];
    fs.writeFileSync(fake, `${lines.join('\n')}\n`, { mode: 0o755 });
    await withTool({ home: x.home, args: ['--sample', '--kiro', fake] }, async (y) => {
      y.project = x.project;
      const t = await y.task(id, 'stopped');
      expect(t.why).toContain('途中で終わりました');
      expect((await y.view()).version).toBe('9.9.9');
      await sleep(500);
      const left = fs.readdirSync('/proc').filter((pid) => {
        try {
          return fs.readFileSync(`/proc/${pid}/environ`, 'utf8').includes(`KM_HOME=${x.home}\0`);
        } catch {
          return false;
        }
      });
      expect(left).toEqual([String(y.process.pid)]);
    });
  });

  test.each([
    ['noreport', '枠がない'],
    ['malformed', 'JSONが壊れている'],
    ['wrongkey', '合言葉が違う'],
  ])('報告が %s なら、聞き直した後に原文を見せる', async (bad, why) => {
    await withTool({ bad }, async (x) => {
      const auto = x.auto();
      await x.ask(0);
      const id = await x.start('agree');
      const t = await x.task(id, 'unread');
      expect(t.why).toBe(why);
      expect((await x.view()).msgs.some((m) => m.who === id && m.text.includes('聞き直し'))).toBe(
        true,
      );
      await x.do('asDone', { id });
      await x.task(id, 'agree');
      auto.stop();
    });
  });

  test('1回の聞き直しで読める', async () => {
    await withTool({ bad: 'noreport1' }, async (x) => {
      const auto = x.auto();
      await x.ask(0);
      const t = await x.task(await x.start('agree'), 'agree');
      expect(t.report?.status).toBe('done');
      auto.stop();
    });
  });

  test('応答の後に届いた報告を拾う', async () => {
    await withTool({ bad: 'late' }, async (x) => {
      const auto = x.auto();
      await x.ask(0);
      const t = await x.task(await x.start('agree'), 'agree');
      expect(t.report?.status).toBe('done');
      auto.stop();
    });
  });
});
