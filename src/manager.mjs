// 管理役。あなた、メイン、作業のあいだの連絡をすべて受け持つ。
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { randomBytes } from 'node:crypto'; import { spawn } from 'node:child_process';
import { Agent, Fail } from './acp.mjs'; import { killTree, procs, same, WIN } from './proc.mjs'; import * as G from './git.mjs';
import { readReport, readManager, reportRule, managerRule, again } from './blocks.mjs'; import { judge, cmdOf, filesOf, isCommand } from './policy.mjs';
const now = () => new Date().toISOString(), rnd = () => randomBytes(3).toString('hex');
const TEST_MS = Number(process.env.KM_TEST_MS || 15 * 60_000), LATE_MS = Number(process.env.KM_LATE_MS || 4_000);
const cut = (s, n) => s.length > n ? s.slice(0, n) + `\n（長いため${s.length - n}文字を省略）` : s;
const LIVE = ['preparing', 'running'], OPEN = ['preparing', 'running', 'question', 'blocked', 'contract', 'check', 'ready', 'unread', 'stopped'];
const UTF8 = '日本語を表示するPowerShellのコマンドには、先頭に [Console]::OutputEncoding=[Text.Encoding]::UTF8; を付けてください。付けないと文字化けします。';
export class Bad extends Error {}
const must = (x, m) => { if (!x) throw new Bad(m); return x; };

export class Manager {
  constructor(o) { Object.assign(this, o); this.rev = 1; this.waiters = new Set(); this.actors = new Map(); this.asks = new Map(); this.runs = new Map(); this.closing = false; fs.mkdirSync(path.join(this.data, 'agents'), { recursive: true }); }
  // ── 画面への知らせ ──
  touch() { if (this.t) return; this.t = setTimeout(() => { this.t = null; this.rev++; for (const f of this.waiters) f(); this.waiters.clear(); }, 80); }
  save(k, d) { this.store.put(k, d); this.touch(); return d; }
  log(job, who, to, text, x = {}) { return this.save('msg', { id: `m${String(this.store.next('msg')).padStart(7, '0')}`, job, who, to, text, at: now(), ...x }); }
  settings() { return this.store.get('kv', 'settings') || { id: 'settings', max: 2, hooks: true, wtRoot: this.wtRoot }; }
  repo(id) { return must(this.store.get('repo', id), 'リポジトリが見つかりません。'); }
  task(id) { return must(this.store.get('task', id), '作業が見つかりません。'); }
  job(id) { return must(this.store.get('job', id), '案件が見つかりません。'); }
  tasks(job) { return this.store.all('task', t => t.job === job); }
  setTask(t, x) { Object.assign(t, x, { at: now() }); return this.save('task', t); }

  // ── 起動時: 前回の残りを片付け、動いていたものは「停止」にする ──
  async recover() {
    const left = this.store.all('proc');
    if (left.length) { const all = await procs(); if (all) { for (const p of left) { if (all.some(a => same(a, p))) killTree(p.pid); this.store.del('proc', p.id); } } }
    for (const t of this.store.all('task')) if (LIVE.includes(t.state)) this.setTask(t, { state: 'stopped', why: '前回、この道具かPCが途中で終わりました' });
    for (const j of this.store.all('job')) if (j.main === 'running') this.save('job', Object.assign(j, { main: 'stopped', mainWhy: '前回、この道具かPCが途中で終わりました' }));
  }

  // ── Kiroの起動 ──
  mcpFiles(cwd) {
    const home = process.env.KIRO_HOME && path.isAbsolute(process.env.KIRO_HOME) ? process.env.KIRO_HOME : path.join(os.homedir(), '.kiro');
    return [...(this.practice ? [] : [path.join(home, 'settings', 'mcp.json')]), path.join(cwd, '.kiro', 'settings', 'mcp.json')].filter(f => { try { return countMcp(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) !== 0; } catch { return false; } });
  }
  async startActor(id, cwd, onAsk) {
    const bad = this.mcpFiles(cwd); if (bad.length) throw new Fail('有効なMCPサーバーの登録がある', `起動していません。登録のあるファイル: ${bad.join('、')}`);
    const act = { id, busy: false, key: null, live: '', n: 0 };
    const agents = path.join(cwd, '.kiro', 'agents'), snap = () => { try { return fs.readdirSync(agents).map(f => f + ':' + G.hash(path.join(agents, f))).join('|'); } catch { return ''; } }, before = snap();
    act.agent = new Agent({ cmd: this.kiro.cmd, args: [...this.kiro.pre, 'acp', '--agent-engine=v3'], cwd, hooks: this.settings().hooks, onAsk,
      env: { ...process.env, KIRO_AGENT_CONFIG_DIR: path.join(this.data, 'agents'), ...(this.practice && { KM_PRACTICE: path.join(this.data, 'practice-') }) },
      onFlow: k => { if (k === 'run_start') act.flow = true; }, onDead: () => { for (const [k, a] of this.asks) if (a.actor === id) { this.asks.delete(k); a.done(false); } this.touch(); } });
    this.actors.set(id, act);
    try {
      await act.agent.boot();
      act.session = await act.agent.open(cwd, k => { if (k === 'late') this.late(act); act.live = act.session?.text || ''; this.touch(); });
      const mine = await act.agent.tree(); act.procs = mine.map(p => this.store.put('proc', { id: `${p.pid}-${p.start}`, ...p }).id);
    } catch (e) { await this.stopActor(id); throw e; }
    if (snap() !== before) act.note = 'Kiroが起動時に.kiro/agentsの形式を書き換えました。コミットに入れないよう確かめてください。';
    return act;
  }
  async stopActor(id) { const a = this.actors.get(id); if (!a) return; await a.agent.stop(); for (const p of a.procs || []) this.store.del('proc', p); if (this.actors.get(id) === a) this.actors.delete(id); this.touch(); }

  // 1回の応答。枠を読めなければ、1回だけ理由を示して聞き直す
  async turn(act, text, rule, read) {
    act.busy = true; act.live = '';
    try {
      act.key = rnd(); let r = await act.session.prompt(text + rule(act.key)), v = read(r.text, act.key); const raw = [r.text];
      if (!v.ok && r.stop === 'cancelled') throw new Fail('中断した');
      if (!v.ok) { act.key = rnd(); const q = again(v, rule(act.key)); const r2 = await act.session.prompt(q); v = read(r2.text, act.key); raw.push(r2.text); if (r2.stop === 'cancelled') throw new Fail('中断した'); r = { ...r2, open: r.open + r2.open }; }
      return { v, raw: raw.join('\n\n――― 聞き直し ―――\n\n'), open: r.open };
    } finally { act.busy = false; act.live = ''; this.touch(); }
  }
  // 応答が終わった後にKiroが自分から話した時（裏のコマンドが終わった時など）
  late(act) {
    if (act.busy) return; clearTimeout(act.lateT);
    act.lateT = setTimeout(() => { if (act.busy || !act.key || !act.onLate) return; const v = readReport(act.session.text.slice(act.seen || 0), act.key); act.seen = act.session.text.length; if (v.ok) act.onLate(v); }, LATE_MS);
  }

  // ── 許可 ──
  ask(actor, job, label, tc, j) {
    return new Promise(done => {
      const id = 'a' + rnd(), fin = (yes, by) => { this.asks.delete(id); this.save('perm', { id, job, actor, what: a.command || a.title, files: a.files, yes, by, at: now() }); done(yes); };
      const a = { id, actor, job, label, title: String(tc.title || '内容の説明がない操作').slice(0, 300), kind: tc.kind || '', command: isCommand(tc) ? cmdOf(tc) : null, files: filesOf(tc), care: j.care || [], canRemember: !!j.canRemember, at: now(),
        detail: cut((Array.isArray(tc.content) ? tc.content : []).filter(c => c?.type === 'diff').map(c => String(c.newText ?? '')).join('\n') || JSON.stringify(tc.rawInput ?? {}, null, 2), 20_000), done: (yes, by = 'Kiroが先に終わった') => fin(yes, by) };
      this.asks.set(id, a); this.touch();
    });
  }
  async decide(actor, job, label, root, remember, tc) {
    const j = judge(tc, { root, remember: remember() });
    if (j.auto) { if (isCommand(tc)) this.save('perm', { id: 'a' + rnd(), job, actor, what: cmdOf(tc), files: [], yes: j.auto === 'allow', by: j.note || '自動', at: now() }); return j.auto === 'allow'; }
    return this.ask(actor, job, label, tc, j);       // 時間切れはない。答えるまで待つ
  }
  permit({ id, yes, remember }) {
    const a = must(this.asks.get(id), 'この求めは、もう終わっています。');
    if (yes && remember && a.canRemember && this.store.get('task', a.actor)) { const t = this.task(a.actor); this.setTask(t, { remember: [...new Set([...(t.remember || []), a.command])] }); }
    a.done(yes === true, 'あなた');
  }

  // ── メイン ──
  outline(r) {
    const L = []; const walk = d => { let e = []; try { e = fs.readdirSync(path.join(r.dir, d), { withFileTypes: true }); } catch {} for (const x of e) { if (L.length > 60) return; const p = d + '/' + x.name; if (x.isDirectory()) walk(p); else if (x.isFile() && /\.md$/.test(x.name)) { let h = ''; try { h = /^#+\s*(.+)$/m.exec(fs.readFileSync(path.join(r.dir, p), 'utf8').slice(0, 4000))?.[1] || ''; } catch {} L.push(`  - ${p}${h ? `（${h.slice(0, 60)}）` : ''}`); } } };
    walk('.kiro/steering'); walk('.kiro/specs'); return L.join('\n') || '  （なし）';
  }
  mainIntro(j) {
    const repos = j.repos.map(id => this.repo(id));
    return `あなたは「メイン」です。複数のリポジトリにまたがる1つの案件を進めます。コードは書かず、ファイルも変えず、分担を決めて各作業に頼み、報告をまとめます。

案件: ${j.title}

リポジトリ:
${repos.map(r => `- ${r.name}: ${r.about || '説明なし'}（本線 ${r.base}）\n${this.outline(r)}`).join('\n')}

進め方:
1. 両方のリポジトリに関わる変更は、先にAPI契約だけを決める作業（"kind": "contract"）を、APIを提供する側のリポジトリに1つ頼みます。
2. 契約が承認されたと知らせが来たら、各リポジトリの作業（"kind": "work"）を頼みます。同時に動くのは${this.settings().max}つまで、1つのリポジトリには1つまでです。
3. 作業から質問が来たら、契約と案件の目的から答えられるものは "send" で答え、決められないものは "ask_user" で利用者に聞きます。
4. 開始と返事は、利用者が確かめてから送られます。プッシュと本線への統合は利用者が行うので、頼まないでください。
5. すべての作業の確認が済んだら "finish" を書きます。契約を変える時は、契約の作業からやり直します。`;
  }
  // 会話を新しく始める時は、台帳からこれまでの経過を渡す（Kiroの記憶には頼らない）
  mainHandover(j) {
    const m = this.store.all('msg', m => m.job === j.id && (m.who === 'user' && m.to === 'main' || m.who === 'main')).slice(-20).map(m => `${m.who === 'user' ? '利用者' : 'メイン（あなた）'}: ${cut(m.text, 1500)}`).join('\n\n');
    return `${this.mainIntro(j)}

これは前の会話の続きです。前の会話の記録は次のとおりです。
契約: ${j.contract ? `${j.contract.repo} の ${j.contract.commit.slice(0, 9)}（承認済み）` : 'まだない'}
作業の状況:
${this.tasks(j.id).filter(t => t.state !== 'dropped').map(t => `- ${t.id} ${this.repo(t.repo).name}「${t.title}」: ${STATE[t.state]}${t.report ? `。最後の報告: ${t.report.summary}` : ''}`).join('\n') || '- なし'}

やり取り:
${m || 'なし'}`;
  }
  // 出来事はためておき、メインの手が空いた時にまとめて渡す
  tell(job, text, x = {}) { const j = this.job(job); if (j.state !== 'active') return; j.inbox.push(text); this.save('job', j); this.log(job, 'manager', 'main', text); if (!x.hold) this.pump(job); }
  say({ job, text }) { const j = this.job(job); must(j.state === 'active', 'この案件は終わっています。'); must(typeof text === 'string' && text.trim(), '文を書いてください。'); this.log(job, 'user', 'main', text.trim()); if (j.question) j.question = null; if (j.main === 'stopped') j.main = 'idle'; j.inbox.push(`利用者から:\n${text.trim()}`); this.save('job', j); this.pump(job); }
  async pump(id) {
    const j = this.job(id); if (this.closing || j.main === 'running' || j.main === 'stopped' || !j.inbox.length || j.state !== 'active') return;
    const batch = j.inbox.slice(); this.save('job', Object.assign(j, { main: 'running', mainWhy: '' })); const aid = 'main-' + id;
    try {
      let act = this.actors.get(aid), text = batch.join('\n\n');
      if (!act || act.agent.dead) {
        if (act) await this.stopActor(aid);
        const cwd = path.join(this.data, 'jobs', id); fs.mkdirSync(cwd, { recursive: true });
        act = await this.startActor(aid, cwd, tc => this.decide(aid, id, 'メイン', cwd, () => [], tc));
        text = (j.started ? this.mainHandover(j) + '\n\n続けて、次の知らせに対応してください。\n\n' : this.mainIntro(j) + '\n\n') + text;
        j.started = true;
      }
      const names = () => ({ repos: j.repos.map(r => this.repo(r).name), tasks: this.tasks(id).filter(t => OPEN.includes(t.state)).map(t => t.id) });
      const { v, raw } = await this.turn(act, text, managerRule, (t, k) => readManager(t, k, names()));
      j.inbox.splice(0, batch.length);
      this.log(id, 'main', 'user', v.ok ? v.body || '（本文なし）' : raw, { bad: v.ok ? undefined : 'メインの返答から、頼みごとの枠を読み取れませんでした。原文を表示しています。', actions: v.ok ? v.actions.map(a => a.type) : undefined });
      if (v.ok) for (const a of v.actions) this.act(j, a);
      this.save('job', Object.assign(j, { main: 'idle' })); this.pump(id);
    } catch (e) { const live = this.actors.get(aid); if (live) { live.busy = false; await this.stopActor(aid); } this.save('job', Object.assign(j, { main: 'stopped', mainWhy: whyOf(e) })); }
  }
  act(j, a) {
    if (a.type === 'start') { const r = this.store.all('repo', r => r.name === a.repo && j.repos.includes(r.id))[0]; this.save('task', { id: 't' + this.store.next('task'), job: j.id, repo: r.id, kind: a.kind, title: a.title, goal: a.goal, done: a.done, state: 'proposed', remember: [], contract: null, at: now() }); }
    if (a.type === 'send') { const t = this.task(a.task); this.setTask(t, { proposal: a.text }); }
    if (a.type === 'ask_user') j.question = { text: a.question, options: a.options };
    if (a.type === 'finish') j.finish = a.summary;
  }
  resumeMain({ job }) { const j = this.job(job); must(j.main === 'stopped', 'メインは止まっていません。'); this.save('job', Object.assign(j, { main: 'idle', mainWhy: '' })); if (!j.inbox.length) j.inbox.push('会話を引き継ぎました。今の状況を短くまとめ、次に要ることがあれば頼んでください。'); this.pump(job); }

  // ── 案件とrepo ──
  async saveRepo({ id, name, dir, base, about = '', prepare = '', test = '' }) {
    for (const [v, n] of [[name, '名前'], [dir, '場所'], [base, '本線']]) must(typeof v === 'string' && v.trim(), `${n}を書いてください。`);
    name = name.trim(); dir = path.resolve(dir.trim()); base = base.trim(); must(/^[\p{L}\p{N}_.-]{1,40}$/u.test(name), '名前は、文字、数字、_ . - だけで40文字までにしてください。'); must(!base.startsWith('-'), '本線の名前を確かめてください。');
    must(!this.store.all('repo', r => r.name === name && r.id !== id).length, '同じ名前のリポジトリがあります。');
    const c = await G.inspect(dir, base); must(c.ok, c.error);
    if (id) must(!this.store.all('task', t => t.repo === id && LIVE.includes(t.state)).length, '作業が動いている間は変えられません。');
    if (id && this.repo(id).dir !== dir) must(!this.store.all('wt', w => w.repo === id && !w.gone).length, '作業フォルダが残っている間は、場所を変えられません。');
    this.save('repo', { id: id || 'r' + this.store.next('repo'), name, dir, base, about: String(about).slice(0, 500), prepare: String(prepare).trim(), test: String(test).trim(), notes: c.notes }); return { notes: c.notes };
  }
  removeRepo({ id }) { must(!this.store.all('job', j => j.state === 'active' && j.repos.includes(id)).length, '進行中の案件で使っています。'); this.store.del('repo', id); this.touch(); }
  setSettings({ max, hooks, wtRoot }) { const s = this.settings(); must([1, 2].includes(max), '同時に動かす数は1か2です。'); must(typeof wtRoot === 'string' && path.isAbsolute(wtRoot), '作業フォルダの置き場所は、C:\\から始まる場所を書いてください。'); this.save('kv', { ...s, max, hooks: hooks === true, wtRoot }); }
  newJob({ title, text, repos }) {
    must(typeof title === 'string' && title.trim(), '題名を書いてください。'); must(typeof text === 'string' && text.trim(), '頼みたいことを書いてください。'); must(Array.isArray(repos) && repos.length >= 1, 'リポジトリを選んでください。'); repos.forEach(r => this.repo(r));
    const j = this.save('job', { id: 'j' + this.store.next('job'), title: title.trim().slice(0, 120), repos: [...new Set(repos)], state: 'active', main: 'idle', inbox: [], contract: null, started: false, at: now() });
    this.say({ job: j.id, text }); return { id: j.id };
  }

  // ── 作業 ──
  async ensureWt(t) {
    const id = t.job + '-' + t.repo, r = this.repo(t.repo); let w = this.store.get('wt', id);
    if (w && !w.gone && fs.existsSync(w.dir)) return w;
    must(!w || w.gone, '作業フォルダが見つかりません。手で動かした場合は、元の場所に戻してください。');
    const tag = rnd(), branch = `kiro/${t.job}-${r.id}-${tag}`, dir = path.join(this.settings().wtRoot, `${t.job}-${r.id}-${tag}`);
    const a = await G.addWorktree(r, dir, branch); w = this.save('wt', { id, job: t.job, repo: t.repo, dir, branch, ...a, prepared: !r.prepare });
    return w;
  }
  busyOn(t) { return this.store.all('task', x => x.repo === t.repo && x.id !== t.id && LIVE.includes(x.state))[0]; }
  approveStart({ id, title, goal, done }) {
    const t = this.task(id); must(t.state === 'proposed', 'この作業は、もう始まっています。');
    for (const v of [title, goal, done]) must(typeof v === 'string' && v.trim(), '題名、すること、完了の条件を書いてください。');
    const open = this.store.all('task', x => x.job === t.job && x.repo === t.repo && x.id !== id && OPEN.includes(x.state))[0]; must(!open, `同じリポジトリの作業 ${open?.id} が終わっていません。先に確認を済ませるか、取り下げてください。`);
    const j = this.job(t.job); must(j.state === 'active', 'この案件は終わっています。');
    Object.assign(t, { title: title.trim(), goal: goal.trim(), done: done.trim(), contract: t.kind === 'work' ? j.contract?.commit || null : null }); this.begin(t, '');
  }
  dropTask({ id }) { const t = this.task(id); must(!LIVE.includes(t.state), '先に停止してください。'); const was = t.state; this.setTask(t, { state: 'dropped', proposal: null }); this.stopActor(id); this.tell(t.job, `利用者が作業 ${id}「${t.title}」を${was === 'proposed' ? '見送りました' : '取り下げました。変更は作業フォルダに残っています'}。`); }
  slot() { must(this.store.all('task', t => LIVE.includes(t.state)).length < this.settings().max, `同時に動かせるのは${this.settings().max}つまでです。ほかの作業が終わってから始めてください。`); }
  contractFiles(t, w) {
    const j = this.job(t.job); if (!j.contract || t.kind === 'contract') return '';
    if (j.contract.repo === this.repo(t.repo).name) return `API契約: このリポジトリの ${j.contract.commit.slice(0, 9)} で承認済みです（${j.contract.files.join('、')}）。この契約は変えないでください。`;
    const d = path.join(w.dir, '.kiro-manager', 'contract'); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(w.dir, '.kiro-manager', '.gitignore'), '*\n');
    const src = path.join(this.data, 'contracts', j.contract.commit); fs.cpSync(src, d, { recursive: true });
    return `API契約: ${j.contract.repo} の ${j.contract.commit.slice(0, 9)} で承認済みです。写しが .kiro-manager/contract/ にあります（${j.contract.files.join('、')}。変更点は changes.diff）。写しは読むだけで、変えないでください。`;
  }
  intro(t, w) {
    const r = this.repo(t.repo), j = this.job(t.job);
    return `あなたは、リポジトリ「${r.name}」の作業を受け持ちます。今のフォルダは、この案件のための作業フォルダ（worktree）です。

案件: ${j.title}
作業: ${t.title}
すること: ${t.goal}
完了の条件: ${t.done}
${this.contractFiles(t, w)}
${t.kind === 'contract' ? '\nこの作業ではAPI契約の定義ファイルだけを変え、実装はしないでください。\n' : ''}
守ること:
- このフォルダの中だけを変えてください。ファイルの変更はシェルではなくKiroの編集機能で行ってください。
- 終わったら、変更を今のブランチにコミットしてください。プッシュ、マージ、ブランチの切り替えはしないでください。
- 決まっていないことは、推測で進めずに質問してください。
- 操作を断られたら、別の方法で同じことをしようとせず、進めないと報告してください。
${WIN ? `- ${UTF8}\n` : ''}${r.test ? `- テストは「${r.test}」です。報告の後に、管理役も同じテストを実行します。\n` : ''}`;
  }
  async handover(t, w) {
    const s = await G.summary(w), m = this.store.all('msg', m => m.job === t.job && (m.who === t.id || m.to === t.id)).slice(-10);
    return `${this.intro(t, w)}
これは途中まで進んだ作業の続きです。前の会話の記憶はないので、次の記録とフォルダの中身を見て、続きから進めてください。同じ変更を二重に入れないでください。
済んだコミット: ${s.log.map(c => `${c.h} ${c.s}`).join('、') || 'なし'}
まだコミットしていない変更: ${s.dirty.slice(0, 40).join('、') || 'なし'}
最後の報告: ${t.report ? `${t.report.status} ${t.report.summary}${t.report.question ? ` 質問: ${t.report.question}` : ''}` : 'なし'}
これまでのやり取り:
${m.map(x => `${x.who === t.id ? 'あなた' : '管理役'}: ${cut(x.text, 1500)}`).join('\n\n') || 'なし'}
`;
  }
  begin(t, text) {
    this.slot(); const b = this.busyOn(t); must(!b, `同じリポジトリの作業 ${b?.id} が動いています。`);
    this.setTask(t, { state: 'preparing', why: '', proposal: null, check: null }); this.runTask(t, text);
  }
  async runTask(t, text) {
    try {
      const w = await this.ensureWt(t), r = this.repo(t.repo);
      if (!w.prepared) { const p = await this.command(t.id, r.prepare, w.dir); this.setTask(t, { prep: { ok: p.ok, out: p.out } }); if (!p.ok) throw new Fail('準備コマンドが失敗した', r.prepare); this.save('wt', Object.assign(w, { prepared: true })); }
      let act = this.actors.get(t.id), full = text;
      if (!act || act.agent.dead) {
        if (act) await this.stopActor(t.id);
        act = await this.startActor(t.id, w.dir, tc => this.decide(t.id, t.job, `${r.name}の作業`, w.dir, () => this.task(t.id).remember || [], tc));
        full = (t.begun ? await this.handover(t, w) : this.intro(t, w)) + (text ? `\n今回の指示:\n${text}` : '');
        if (act.note) this.setTask(t, { warn: act.note });
      }
      if (t.state !== 'preparing') { await this.stopActor(t.id); return; }                       // 準備の間に止められた
      this.log(t.job, 'manager', t.id, full); this.setTask(t, { state: 'running', begun: true });
      const { v, raw, open } = await this.turn(act, full, reportRule, readReport);
      act.seen = act.session.text.length; act.onLate = v2 => { if (['check', 'ready', 'unread'].includes(t.state)) { this.log(t.job, t.id, 'manager', v2.body + '\n\n（応答の後に届いた報告）'); this.got(t, w, v2, 0); } };
      this.log(t.job, t.id, 'manager', raw);
      await this.got(t, w, v, open);
    } catch (e) { const halted = t.halt, a = this.actors.get(t.id); if (a) await this.stopActor(t.id); if (this.store.get('task', t.id).state !== 'dropped') this.setTask(t, { state: 'stopped', why: t.halt || whyOf(e), halt: null }); if (!this.closing) this.tell(t.job, `作業 ${t.id} が止まりました。理由: ${t.why}。再開は利用者が行います。`, { hold: !!halted }); }
  }
  async got(t, w, v, open) {
    if (!v.ok) return void this.setTask(t, { state: 'unread', why: v.why });
    const p = v.report; this.setTask(t, { report: p, why: '' });
    if (p.status === 'question') { this.setTask(t, { state: 'question' }); return this.tell(t.job, `作業 ${t.id}（${this.repo(t.repo).name}）からの質問: ${p.question}${p.options.length ? `\n選択肢: ${p.options.join(' / ')}` : ''}\n状況: ${p.summary}`); }
    if (p.status === 'blocked') { this.setTask(t, { state: 'blocked', why: p.summary }); return this.tell(t.job, `作業 ${t.id} は進めないと報告しました: ${p.summary}`); }
    await this.check(t, w, open);
  }
  // 「完了」と書かれても完了にはしない。差分とテストを管理役が自分で調べる
  async check(t, w, open = 0) {
    this.setTask(t, { state: 'check', checking: true, check: null }); const r = this.repo(t.repo), notes = [];
    try {
      let s = await G.summary(w), test = null;
      if (t.kind === 'work' && r.test) { test = await this.command(t.id, r.test, w.dir); s = await G.summary(w); }
      if (t.state !== 'check') return;
      if (open) notes.push('終わっていないコマンドがあるかもしれません。');
      if (!s.files.length) notes.push('変更が1つもありません。'); if (s.dirty.length) notes.push(`コミットしていない変更が${s.dirty.length}件あります。`);
      if (t.kind === 'work' && !r.test) notes.push('テストのコマンドが登録されていないため、テストは未実行です。');
      const contracts = this.job(t.job).contract; if (contracts && t.kind === 'work' && t.contract !== contracts.commit) notes.push('古い契約で始めた作業です。');
      const check = { test: test && { ok: test.ok, out: test.out, cmd: r.test, ms: test.ms }, files: s.files, log: s.log, head: s.head, dirty: s.dirty, notes, at: now() };
      const good = test?.ok && !notes.length;
      this.setTask(t, { checking: false, check, state: t.kind === 'contract' ? 'contract' : good ? 'ready' : 'check' });
      this.tell(t.job, `作業 ${t.id}（${r.name}「${t.title}」）が終わったと報告しました: ${t.report.summary}\n管理役の確認: 変更${s.files.length}ファイル、コミット${s.log.length}件${test ? `、テスト${test.ok ? '合格' : '不合格'}` : ''}${notes.length ? '。' + notes.join('') : ''}${test && !test.ok ? `\nテストの出力の終わり:\n${test.out.slice(-1500)}` : ''}${t.kind === 'contract' ? '\n契約は、利用者が承認するまで待ってください。' : ''}`);
    } catch (e) { this.setTask(t, { checking: false, state: 'check', check: { files: [], log: [], dirty: [], notes: ['確認の途中で失敗しました: ' + String(e.message).slice(0, 300)], at: now() } }); }
  }
  // 登録されたコマンドを実行する。日本語版Windowsの文字コードで届いた出力も読む
  command(id, cmd, cwd) {
    return new Promise(ok => {
      const t0 = Date.now(), p = spawn(cmd, { cwd, shell: true, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1' } }), b = []; let n = 0, late = false;
      const add = d => { if (n < 4e6) b.push(d); n += d.length; }; p.stdout.on('data', add); p.stderr.on('data', add);
      const timer = setTimeout(() => { late = true; killTree(p.pid); }, TEST_MS); this.runs.set(id, p);
      const end = code => { clearTimeout(timer); if (this.runs.get(id) === p) this.runs.delete(id); let s; const buf = Buffer.concat(b); try { s = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { s = new TextDecoder('shift_jis').decode(buf); } ok({ ok: code === 0, ms: Date.now() - t0, out: (late ? '（時間がかかりすぎたため止めました）\n' : '') + s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').slice(-20_000) }); };
      p.on('error', e => { add(Buffer.from(String(e.message))); end(-1); }); p.on('close', end);
    });
  }
  send(t, text, from) { must(typeof text === 'string' && text.trim(), '文を書いてください。'); must(!LIVE.includes(t.state) && !t.checking, '作業が動いています。終わってから送ってください。'); must(OPEN.includes(t.state), 'この作業は終わっています。'); this.begin(t, text.trim()); if (from !== 'main') this.tell(t.job, `利用者が作業 ${t.id} に直接伝えました: ${text.trim()}`); }
  answer({ id, text }) { this.send(this.task(id), text, 'user'); }
  sendProposal({ id, text }) { const t = this.task(id); must(t.proposal, 'メインの返事案はもうありません。'); this.send(t, text, text.trim() === t.proposal.trim() ? 'main' : 'user'); }
  dropProposal({ id }) { this.setTask(this.task(id), { proposal: null }); }
  resume({ id }) { const t = this.task(id); must(t.state === 'stopped', 'この作業は止まっていません。'); this.begin(t, '続きから進めてください。'); }
  async stop({ id }) { const t = this.task(id); must(LIVE.includes(t.state) || t.checking, 'この作業は動いていません。'); t.halt = 'あなたが止めました'; const p = this.runs.get(id); if (p) killTree(p.pid); const a = this.actors.get(id); if (a?.session?.turn) a.session.cancel(); await this.stopActor(id); if (!p && LIVE.includes(t.state) && !a) this.setTask(t, { state: 'stopped', why: t.halt, halt: null }); }
  async stopMain({ job }) { await this.stopActor('main-' + job); }
  asDone({ id }) { const t = this.task(id); must(t.state === 'unread', '報告を読み取れなかった作業だけで使えます。'); this.setTask(t, { report: { status: 'done', summary: '利用者が原文を読んで、終わったと判断しました', question: '', options: [] } }); this.check(t, this.store.get('wt', t.job + '-' + t.repo)); }
  recheck({ id }) { const t = this.task(id); must(['check', 'ready', 'contract'].includes(t.state) && !t.checking, '今は確認できません。'); this.slot(); this.check(t, this.store.get('wt', t.job + '-' + t.repo)); }
  async approveContract({ id }) {
    const t = this.task(id), w = this.store.get('wt', t.job + '-' + t.repo), j = this.job(t.job); must(t.state === 'contract' && !t.checking, 'この契約は、今は承認できません。');
    const s = await G.summary(w); must(!s.dirty.length, 'コミットしていない変更があります。コミットを頼んでから承認してください。'); must(s.files.length, '変更がありません。'); must(s.head === t.check.head, '見ていた後に変更が入りました。もう一度確認してください。');
    const d = path.join(this.data, 'contracts', s.head), files = s.files.map(f => f.file); fs.mkdirSync(d, { recursive: true });
    for (const f of files) { const r = await G.git(w.dir, ['show', `${s.head}:${f}`], { raw: true, soft: true }); if (r.code === 0) { const to = path.join(d, f); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.writeFileSync(to, r.out); } }
    fs.writeFileSync(path.join(d, 'changes.diff'), await G.git(w.dir, ['diff', '--no-ext-diff', '--no-textconv', w.base, s.head]));
    this.save('job', Object.assign(j, { contract: { repo: this.repo(t.repo).name, commit: s.head, files, at: now() } })); this.setTask(t, { state: 'done' }); this.stopActor(id);
    this.tell(t.job, `利用者がAPI契約を承認しました。${this.repo(t.repo).name} の ${s.head.slice(0, 9)}、ファイル: ${files.join('、')}。内容の要約: ${t.report.summary}\n各リポジトリの作業を頼んでください。`);
  }
  accept({ id }) { const t = this.task(id); must(t.state === 'check' && !t.checking, '今は進められません。'); this.setTask(t, { state: 'ready' }); }
  async merged({ id }) {
    const t = this.task(id), w = this.store.get('wt', t.job + '-' + t.repo), r = this.repo(t.repo); must(t.state === 'ready', '確認が済んだ作業だけで使えます。');
    const inBase = (await G.git(r.dir, ['merge-base', '--is-ancestor', t.check.head, `refs/heads/${r.base}`], { raw: true, soft: true })).code === 0;
    this.setTask(t, { state: 'done', merged: inBase ? '本線に入っています' : '本線では、このコミットは見つかりません（まとめて統合した場合は正常です）' }); this.stopActor(id); this.tell(t.job, `作業 ${id} の結果を、利用者が確認して完了にしました。`);
  }
  finishJob({ id }) { const j = this.job(id); must(!this.tasks(id).some(t => LIVE.includes(t.state)), '動いている作業があります。先に停止してください。'); for (const t of this.tasks(id)) { if (t.state === 'proposed') this.setTask(t, { state: 'dropped' }); this.stopActor(t.id); } this.save('job', Object.assign(j, { state: 'finished', main: 'idle', question: null, inbox: [] })); this.stopActor('main-' + id); }
  keepJob({ id }) { this.save('job', Object.assign(this.job(id), { finish: null })); }
  async cleanup({ id, sure }) {
    const w = must(this.store.get('wt', id), '作業フォルダが見つかりません。'); must(!w.gone, 'もう片付いています。'); must(this.job(w.job).state === 'finished', '案件を終えてから片付けてください。');
    if (!sure) return { dir: w.dir, branch: w.branch, ...(await G.removable(w)) };
    await G.removeWorktree(this.repo(w.repo), w); this.save('wt', Object.assign(w, { gone: true }));
  }
  diff(id, file) { const t = this.task(id), w = must(this.store.get('wt', t.job + '-' + t.repo), 'まだ変更がありません。'); return G.patch(w, file); }

  // ── 画面に渡す全体 ──
  view(job) {
    const act = id => { const a = this.actors.get(id); return a && { live: a.live.slice(-6000), tools: a.session ? [...a.session.tools.values()].slice(-12).map(t => ({ title: String((t.kind === 'execute' && cmdOf(t)) || t.title || cmdOf(t) || '').slice(0, 200), status: t.status })) : [], quiet: a.busy && a.session?.last && !a.session.asking ? Math.round((Date.now() - a.session.last) / 1000) : 0, flow: !!a.flow }; };
    const asks = [...this.asks.values()].map(({ done, ...a }) => a);
    return { rev: this.rev, practice: this.practice, sample: this.sample, version: this.kiro.ver || '', mcp: 0, settings: this.settings(), repos: this.store.all('repo'), asks,
      jobs: this.store.all('job').map(({ inbox, ...j }) => ({ ...j, waiting: inbox.length, need: this.need(j, asks) })),
      tasks: job ? this.tasks(job).map(t => ({ ...t, act: act(t.id), asking: asks.some(a => a.actor === t.id) })) : [], main: job ? act('main-' + job) : null,
      msgs: job ? this.store.all('msg', m => m.job === job).slice(-300) : [], perms: job ? this.store.all('perm', p => p.job === job).slice(-100) : [], wts: this.store.all('wt', w => w.job === job), running: this.actors.size };
  }
  need(j, asks) { if (j.state !== 'active') return 0; return asks.filter(a => a.job === j.id).length + (j.question ? 1 : 0) + (j.finish ? 1 : 0) + (j.main === 'stopped' ? 1 : 0) + this.tasks(j.id).filter(t => ['proposed', 'question', 'blocked', 'contract', 'check', 'ready', 'unread', 'stopped'].includes(t.state) && !t.checking).length; }
  wait(rev, ms) { return this.rev !== rev ? Promise.resolve() : new Promise(ok => { const f = () => { clearTimeout(t); this.waiters.delete(f); ok(); }, t = setTimeout(f, ms); this.waiters.add(f); }); }
  async close() { if (this.closing) return; this.closing = true; for (const p of this.runs.values()) killTree(p.pid); for (const t of this.store.all('task')) if (LIVE.includes(t.state)) t.halt = 'この道具を終えました'; await Promise.all([...this.actors.keys()].map(id => this.stopActor(id))); for (const t of this.store.all('task')) if (LIVE.includes(t.state)) this.setTask(t, { state: 'stopped', why: 'この道具を終えました', halt: null }); for (const j of this.store.all('job')) if (j.main === 'running') this.save('job', Object.assign(j, { main: 'stopped', mainWhy: 'この道具を終えました' })); }
}
export const STATE = { proposed: '開始の確認待ち', preparing: '準備中', running: '作業中', question: '質問中', blocked: '進めない', contract: '契約の承認待ち', check: '確認中', ready: '統合待ち', unread: '報告を読めない', stopped: '停止', done: '完了', dropped: '取り下げ' };
const whyOf = e => e instanceof Fail || e instanceof Bad ? `${e.kind || e.message}${e.kind && e.message !== e.kind ? `（${e.message}）` : ''}` : `この道具の中で失敗しました（${String(e.message).slice(0, 300)}）`;
export function countMcp(json) { try { return Object.values(JSON.parse(json).mcpServers || {}).filter(s => !s?.disabled).length; } catch { return json.trim() ? -1 : 0; } }
