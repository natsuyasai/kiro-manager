// 返答の最後の「枠」の読み取りと、書き方の説明。
const str = v => typeof v === 'string' && v.trim() !== '';
function pick(text, name, key) {
  if (text.includes('\uFFFD')) return { why: '文字化けしている' };
  const all = [...text.matchAll(new RegExp('```' + name + '[ \\t]*\\r?\\n([\\s\\S]*?)\\r?\\n?[ \\t]*```', 'g'))];
  if (!all.length) return { why: '枠がない' };
  const m = all.at(-1); let j; try { j = JSON.parse(m[1]); } catch { return { why: 'JSONが壊れている' }; }
  if (!j || typeof j !== 'object' || j.key !== key) return { why: '合言葉が違う' };
  return { j, body: (text.slice(0, m.index) + text.slice(m.index + m[0].length)).trim() };
}
const opts = o => Array.isArray(o) ? o.filter(str).slice(0, 6) : [];
export function readReport(text, key) {
  const r = pick(text, 'report', key); if (!r.j) return { ok: false, ...r };
  const j = r.j, miss = [];
  if (j.v !== 1) miss.push('v'); if (!['done', 'question', 'blocked'].includes(j.status)) miss.push('status'); if (!str(j.summary)) miss.push('summary');
  if (j.status === 'question' && !str(j.question)) miss.push('question');
  return miss.length ? { ok: false, why: '項目が足りない', miss } : { ok: true, body: r.body, report: { status: j.status, summary: j.summary, question: str(j.question) ? j.question : '', options: opts(j.options) } };
}
// メインの枠。知らないrepoや作業への指示は、黙って捨てずに形の誤りとして返す
export function readManager(text, key, { repos, tasks }) {
  const r = pick(text, 'manager', key); if (!r.j) return { ok: false, ...r };
  const j = r.j, miss = []; if (j.v !== 1) miss.push('v'); if (!Array.isArray(j.actions)) return { ok: false, why: '項目が足りない', miss: [...miss, 'actions'] };
  const out = [];
  for (const [i, a] of j.actions.slice(0, 10).entries()) {
    const at = k => miss.push(`actions[${i}].${k}`);
    if (a?.type === 'start') { if (!repos.includes(a.repo)) at('repo'); for (const k of ['title', 'goal', 'done']) if (!str(a[k])) at(k); out.push({ type: 'start', repo: a.repo, kind: a.kind === 'contract' ? 'contract' : 'work', title: String(a.title).slice(0, 120), goal: String(a.goal), done: String(a.done) }); }
    else if (a?.type === 'send') { if (!tasks.includes(a.task)) at('task'); if (!str(a.text)) at('text'); out.push({ type: 'send', task: a.task, text: String(a.text) }); }
    else if (a?.type === 'ask_user') { if (!str(a.question)) at('question'); out.push({ type: 'ask_user', question: String(a.question), options: opts(a.options) }); }
    else if (a?.type === 'finish') { if (!str(a.summary)) at('summary'); out.push({ type: 'finish', summary: String(a.summary) }); }
    else at('type');
  }
  return miss.length ? { ok: false, why: '項目が足りない', miss } : { ok: true, body: r.body, actions: out };
}
const why = r => `${r.why}${r.miss ? `（${r.miss.map(m => `"${m}"`).join('、')} がない、または正しくありません）` : ''}`;
export const again = (r, rule) => `先ほどの返答の枠を読み取れませんでした。理由: ${why(r)}。作業はやり直さず、内容は先ほどの結果のまま、枠だけをもう一度書いてください。${rule}`;

export const reportRule = key => `

---
返答のいちばん最後に、次の3つのうち当てはまる1つだけを、同じ形の枠で付けてください。枠の後には何も書かないでください。
裏で動いているコマンドがある間は、終わるまで待ってから書いてください。

終わった時:
\`\`\`report
{ "v": 1, "key": "${key}", "status": "done", "summary": "したことを日本語で1文" }
\`\`\`
質問がある時（質問を書いたら、そこで返答を終える）:
\`\`\`report
{ "v": 1, "key": "${key}", "status": "question", "summary": "今の状況を1文", "question": "質問の文", "options": ["選べる答え1", "選べる答え2"] }
\`\`\`
進めない時:
\`\`\`report
{ "v": 1, "key": "${key}", "status": "blocked", "summary": "進めない理由を1文" }
\`\`\`
keyは上の値をそのまま写してください。`;
export const managerRule = key => `

---
返答のいちばん最後に、次の形の枠を1つだけ付けてください。枠の後には何も書かないでください。頼むことがない時は "actions": [] にします。
\`\`\`manager
{ "v": 1, "key": "${key}", "actions": [
  { "type": "start", "repo": "リポジトリの名前", "kind": "work", "title": "短い題名", "goal": "すること", "done": "完了の条件" },
  { "type": "send", "task": "作業の番号（t1など）", "text": "作業への追加の指示か回答" },
  { "type": "ask_user", "question": "利用者への質問", "options": ["答え1", "答え2"] },
  { "type": "finish", "summary": "案件の結果を1文" }
] }
\`\`\`
使えるtypeはこの4つだけです。要るものだけを書いてください。kindは、API契約だけを決める作業なら "contract"、それ以外は "work" です。keyは上の値をそのまま写してください。`;
