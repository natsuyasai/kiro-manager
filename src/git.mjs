// Gitの操作。プッシュ、本線への統合、ブランチの削除はどこにも書かない。
import fs from 'node:fs'; import path from 'node:path'; import { createHash } from 'node:crypto';
import { run, WIN } from './proc.mjs';
const NOHOOK = ['-c', 'core.hooksPath=' + (WIN ? 'NUL' : '/dev/null')];
export async function git(cwd, args, o = {}) {
  const r = await run('git', ['-c', 'core.quotePath=false', ...(WIN ? ['-c', 'core.longpaths=true'] : []), ...(o.nohook ? NOHOOK : []), ...args], { cwd, ms: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } });
  if (r.code !== 0 && !o.soft) throw new Error(`Gitの操作に失敗しました（${args.find(a => !a.startsWith('-'))}）: ${r.err.toString().trim().slice(0, 400)}`);
  return o.raw ? r : r.out.toString();
}
const one = async (cwd, ...a) => (await git(cwd, a)).trim();
const hash = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
export async function inspect(dir, base) {
  const out = { ok: false, notes: [] };
  if (!path.isAbsolute(dir) || !fs.existsSync(dir)) return { ...out, error: 'フォルダが見つかりません。C:\\から始まる場所を書いてください。' };
  const r = await git(dir, ['rev-parse', '--show-toplevel'], { raw: true, soft: true });
  if (r.code !== 0) return { ...out, error: 'Gitのリポジトリではありません。' };
  const top = path.resolve(r.out.toString().trim()), real = p => { const x = fs.realpathSync.native(p); return WIN ? x.toLowerCase() : x; };
  if (real(top) !== real(dir)) return { ...out, error: `リポジトリのいちばん上のフォルダを指定してください: ${top}` };
  const b = await git(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${base}^{commit}`], { raw: true, soft: true });
  if (b.code !== 0) return { ...out, error: `ブランチ「${base}」が見つかりません。` };
  if (/onedrive/i.test(dir)) out.notes.push('OneDriveの中にあります。同期と重なると遅くなることがあります。');
  if (fs.existsSync(path.join(dir, '.gitmodules'))) out.notes.push('サブモジュールは、作業用の写しには入りません。');
  out.notes.push(fs.existsSync(path.join(dir, '.kiro')) ? '.kiroがあります。' : '.kiroがありません。');
  return { ...out, ok: true, sha: b.out.toString().trim() };
}
export async function addWorktree(repo, dir, branch) {
  const base = await one(repo.dir, 'rev-parse', `refs/heads/${repo.base}^{commit}`);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  await git(repo.dir, ['worktree', 'add', '-b', branch, dir, base], { nohook: true });
  // Gitに入れていない.kiroのファイルは写らないので写す。MCPの設定は写さない
  const copied = [];
  for (const rel of (await git(repo.dir, ['ls-files', '-o', '-z', '--', '.kiro'])).split('\0').filter(Boolean)) {
    const from = path.join(repo.dir, rel), to = path.join(dir, rel);
    if (/mcp\.json$/i.test(rel) || fs.existsSync(to) || !fs.lstatSync(from).isFile() || fs.statSync(from).size > 1e6) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(from, to); copied.push({ rel, hash: hash(to) });
  }
  return { base, copied };
}
const isCopy = (wt, rel) => { const c = wt.copied.find(c => c.rel === rel); try { return !!c && hash(path.join(wt.dir, rel)) === c.hash; } catch { return false; } };
export async function status(wt) {
  const a = (await git(wt.dir, ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames'])).split('\0').filter(Boolean);
  return a.map(x => ({ code: x.slice(0, 2), file: x.slice(3) })).filter(x => !(x.code === '??' && isCopy(wt, x.file)));
}
export async function summary(wt) {
  const num = (await git(wt.dir, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames', '--numstat', '-z', wt.base])).split('\0').filter(Boolean).map(l => { const [a, d, ...f] = l.split('\t'); return { file: f.join('\t'), add: a === '-' ? null : +a, del: d === '-' ? null : +d }; });
  const st = await status(wt);
  for (const s of st) if (s.code === '??') { let n = null; try { const b = fs.readFileSync(path.join(wt.dir, s.file)); if (!b.includes(0)) n = b.toString().split('\n').length - (b.at(-1) === 10 ? 1 : 0); } catch {} num.push({ file: s.file, add: n, del: 0, fresh: true }); }
  const log = (await git(wt.dir, ['log', '--format=%h%x09%s', '-n', '30', `${wt.base}..HEAD`])).trim().split('\n').filter(Boolean).map(l => { const [h, ...s] = l.split('\t'); return { h, s: s.join('\t') }; });
  return { files: num, dirty: st.map(s => s.file), log, head: await one(wt.dir, 'rev-parse', 'HEAD') };
}
export async function patch(wt, file) {
  const s = (await summary(wt)).files.find(f => f.file === file); if (!s) return 'このファイルに変更はありません。';
  if (s.fresh) { const b = fs.readFileSync(path.join(wt.dir, file)); return b.includes(0) ? '文字のファイルではないため表示しません。' : b.toString().slice(0, 200_000).split('\n').map(l => '+' + l).join('\n'); }
  return (await git(wt.dir, ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-textconv', '--no-renames', wt.base, '--', file])).slice(0, 200_000);
}
// 消す前に、消えるものを全部挙げる。未コミットの変更が1つでもあれば消さない
export async function removable(wt) {
  if (!fs.existsSync(wt.dir)) return { gone: true, dirty: [], ignored: [] };
  const ig = (await git(wt.dir, ['ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z'])).split('\0').filter(Boolean).filter(f => !f.startsWith('.kiro-manager') && !isCopy(wt, f));
  return { dirty: (await status(wt)).map(s => s.file), ignored: ig };
}
export async function removeWorktree(repo, wt) {
  const r = await removable(wt); if (r.gone) return; if (r.dirty.length) throw new Error('コミットしていない変更があるため、消しません。');
  for (const c of wt.copied) if (isCopy(wt, c.rel) && !(await git(wt.dir, ['ls-files', '--', c.rel])).trim()) fs.unlinkSync(path.join(wt.dir, c.rel));
  await git(repo.dir, ['worktree', 'remove', wt.dir]);         // --forceは使わない。ブランチは残る
}
export { hash };
