#!/usr/bin/env python3
"""QuintとAlloyのモデルを、まとめて検査する。くわしくは README.md。

使い方: QUINT="quintの動かし方" ALLOY=<alloyのjar> python3 check.py [名前...]
  例: QUINT="npx quint" ALLOY=~/alloy.jar python3 check.py tasks folders
  名前（tasks、told、checks、requests、orders、undo、claude、tools、agents、hooks、fixed、terms、permissions、imports、search、folders、copies、names）を書かなければ全部。
結果: 「予定どおり」なら、守られるはずの性質が守られ、直す前の仕様の問題が見つかった。違えば「予定と違う」と出て、終わりの番号が1になる。
"""
import os, re, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor

HERE = os.path.dirname(os.path.abspath(__file__))
QUINT = os.environ.get('QUINT', 'quint').split()
ALLOY = os.path.expanduser(os.environ.get('ALLOY', 'alloy.jar'))
LOGS = tempfile.mkdtemp(prefix='formal-')
OK, NG = '守られる', '破れる'

# (モデル, 形, 性質, 予定)。_now が今の仕様、_before は直す前。直す前で破れることも見て、モデルが問題を見つけられることを確かめる
Q = [
    ('tasks', 'tasks_before', 'atMostMax', OK),
    *[('tasks', 'tasks_before', p, NG) for p in 'oneWriter stopHolds calmHolds resumeReaches noIdleBlock noStuck noLostOrder'.split()],
    ('tasks', 'tasks_now', 'atMostMax oneWriter stopHolds calmHolds resumeReaches noIdleBlock noStuck noLostOrder', OK),
    ('requests', 'requests_before', 'oneAutoPerWord noAutoUnlessAll', OK),
    *[('requests', 'requests_before', p, NG) for p in 'stopHolds finishMeansOver pausedStays'.split()],
    ('requests', 'requests_awake', 'oneAutoPerWord noAutoUnlessAll finishMeansOver pausedStays wordKept', OK),
    ('requests', 'requests_awake', 'stopHolds', NG),
    ('requests', 'requests_now', 'oneAutoPerWord noAutoUnlessAll stopHolds finishMeansOver pausedStays wordKept', OK),
    ('orders', 'orders_now', 'neverLost onlyOnce atMostTwice', OK),
    ('orders', 'orders_carry', 'neverLost', OK),
    ('orders', 'orders_carry', 'onlyOnce', NG),
    ('undo', 'undo_before', 'editAsks canRedo', OK),
    ('undo', 'undo_before', 'undoAsks', NG),
    # 元に戻す前の確認はあるが、修正の依頼の後の検査と、再適用の後で、利用者の変更が作業の変更に混ざる版
    ('undo', 'undo_restart', 'editAsks canRedo', OK),
    ('undo', 'undo_restart', 'undoAsks', NG),
    # 作業の実行中の利用者の変更を、コマンドの変更と見分けない版
    ('undo', 'undo_blind', 'undoAsks editAsks canRedo', OK),
    ('undo', 'undo_blind', 'undoAsksDuring', NG),
    ('undo', 'undo_now', 'undoAsks undoAsksDuring editAsks canRedo', OK),
    # 分かっていて、そのままにしているもの。README.md
    *[('undo', 'undo_now', p, NG) for p in ('undoAsksInCommand', 'undoAsksUnasked')],
    # Claude Code、ツールの切り替え、ターミナル
    ('claude', 'claude_before', 'neverHangs', OK),
    *[('claude', 'claude_before', p, NG) for p in 'ownResult handedNotStopped'.split()],
    ('claude', 'claude_late', 'neverHangs handedNotStopped', OK),
    ('claude', 'claude_late', 'ownResult', NG),
    ('claude', 'claude_now', 'neverHangs ownResult handedNotStopped', OK),
    *[('tools', 'tools_before', p, NG) for p in 'pickFits flowFits neverSilent'.split()],
    ('tools', 'tools_naive', 'flowFits neverSilent oneTool', OK),
    ('tools', 'tools_naive', 'pickFits', NG),
    # 会話が、所の記録そのものを覚えていた版と、写しを覚えるだけの版
    ('tools', 'tools_alias', 'flowFits neverSilent oneTool', OK),
    *[('tools', 'tools_alias', p, NG) for p in 'pickFits noOldPick'.split()],
    ('tools', 'tools_stale', 'pickFits flowFits neverSilent oneTool', OK),
    ('tools', 'tools_stale', 'noOldPick', NG),
    ('tools', 'tools_one', 'pickFits flowFits neverSilent oneTool noOldPick', OK),
    ('tools', 'tools_one', 'eachStays', NG),
    ('tools', 'tools_now', 'pickFits flowFits neverSilent oneTool noOldPick eachStays', OK),
    ('agents', 'agents_before', 'kiroKeepsTalk neverNeedless neverRefused', OK),
    *[('agents', 'agents_before', p, NG) for p in 'rightAgent hooksFollow'.split()],
    # アプリが入れる部分の書き換え。別の任せ方にしている間に書き換えたアプリの決まりが、続いている会話に渡るか。
    # やめた相談の片付けが、すぐ後に始めた次の相談を止めないか
    ('fixed', 'fixed_before', 'rightReply onlyUserSaves noOrphan', OK),
    *[('fixed', 'fixed_before', p, NG) for p in 'rightRules onlyOnce ownEnd'.split()],
    ('fixed', 'fixed_now', 'rightRules rightReply onlyOnce onlyUserSaves noOrphan ownEnd', OK),
    # 同じ実行の中の続きの応答で、選び直しとhooksの設定を見ていなかった版
    ('agents', 'agents_more', 'rightAgent kiroKeepsTalk neverNeedless', OK),
    *[('agents', 'agents_more', p, NG) for p in 'neverRefused hooksFollow'.split()],
    # 会話を続けると決めた後で、まとめ終わるのを待っていた版。待つ間に選び直すと、止まるか、前の設定のhooksで動く
    ('agents', 'agents_pack', 'rightAgent kiroKeepsTalk neverNeedless', OK),
    *[('agents', 'agents_pack', p, NG) for p in 'neverRefused hooksFollow'.split()],
    ('agents', 'agents_kiro', 'rightAgent kiroKeepsTalk neverNeedless hooksFollow neverRefused', OK),
    ('agents', 'agents_kiro', 'kiroFollows', NG),
    ('agents', 'agents_now', 'rightAgent kiroKeepsTalk neverNeedless hooksFollow kiroFollows neverRefused', OK),
    # Claude Codeのhooks。オフにした後に会話をまとめる時と、hooksに変えられた内容で、もう一度聞かれた時
    ('hooks', 'hooks_before', 'noRogueHook unseenOnlyHooked', OK),
    *[('hooks', 'hooks_before', p, NG) for p in 'hooksFollow seenIsJudged everyRunNoted'.split()],
    # .claude の設定の守りがない形。モデルが、確認なしで書き足されたhooksを見つけられることの確かめ
    ('hooks', 'hooks_open', 'hooksFollow seenIsJudged everyRunNoted unseenOnlyHooked', OK),
    ('hooks', 'hooks_open', 'noRogueHook', NG),
    # 許可した操作が、実行の後の知らせの前に止まった時。何も記録しない版と、hooksを使わない会話でも記録する版
    ('hooks', 'hooks_unseen', 'hooksFollow seenIsJudged noRogueHook unseenOnlyHooked', OK),
    ('hooks', 'hooks_unseen', 'everyRunNoted', NG),
    ('hooks', 'hooks_naive', 'hooksFollow seenIsJudged noRogueHook everyRunNoted', OK),
    ('hooks', 'hooks_naive', 'unseenOnlyHooked', NG),
    ('hooks', 'hooks_now', 'hooksFollow seenIsJudged noRogueHook everyRunNoted unseenOnlyHooked', OK),
    ('terms', 'terms_before', 'atMost quitLeavesNone noHidden goneMeansGone', OK),
    *[('terms', 'terms_before', p, NG) for p in 'neverHurt neverAstray'.split()],
    ('terms', 'terms_now', 'atMost quitLeavesNone noHidden neverHurt goneMeansGone neverAstray', OK),
    # 順番を待つ指示と、検査のやり直し
    ('told', 'told_before', 'calmHolds stopHolds cardAgain', OK),
    *[('told', 'told_before', p, NG) for p in 'neverLost noSilentWait'.split()],
    ('told', 'told_naive', 'neverLost noSilentWait stopHolds cardAgain', OK),
    ('told', 'told_naive', 'calmHolds', NG),
    ('told', 'told_now', 'neverLost noSilentWait calmHolds stopHolds cardAgain', OK),
    ('checks', 'checks_before', 'noStuck', OK),
    *[('checks', 'checks_before', p, NG) for p in 'oneTest stopStops freshOnly'.split()],
    ('checks', 'checks_now', 'oneTest stopStops freshOnly noStuck', OK),
    # 閉じたターミナルのシェルが終わるまでの間に、Linuxではフォルダ名を変えられ、削除と終了も待たなかった版
    ('terms', 'terms_linux', 'atMost noHidden goneMeansGone neverAstray', OK),
    *[('terms', 'terms_linux', p, NG) for p in 'neverHurt quitLeavesNone'.split()],
    # モデルが動いていることの確かめ。破れるはず
    *[('tasks', 'tasks_now', p, NG) for p in ('sawAllDone', 'sawFull')],
    *[('requests', 'requests_now', p, NG) for p in ('sawAllOver', 'sawAuto')],
    ('orders', 'orders_now', 'sawAllSeen', NG),
    ('undo', 'undo_now', 'sawUndone', NG),
    ('claude', 'claude_now', 'sawSecond', NG),
    ('tools', 'tools_now', 'sawClaude', NG),
    *[('agents', 'agents_now', p, NG) for p in ('sawRecast', 'sawPacked')],
    ('fixed', 'fixed_now', 'sawRewrite', NG),
    *[('hooks', 'hooks_now', p, NG) for p in ('sawSwap', 'sawAgain', 'sawUnseen')],
    ('terms', 'terms_now', 'sawTwo', NG),
    ('told', 'told_now', 'sawGiven', NG),
    ('checks', 'checks_now', 'sawThird', NG),
]
# checkは反例がなければ守られる。runは例が見つかれば、モデルが動いている
A = {
    'permissions': dict(denyWins=OK, pushStops=OK, deniedKindStops=OK, askHolds=OK, guardHolds=OK, offAsks=OK, sameForTools=OK,
                        readingChangesNothingBefore=NG, readingChangesNothing=OK, offIgnoresRange=OK, noKeepAsksBefore=NG, noKeepAsks=OK,
                        fixNeverLooser=OK, guardReadAsks=NG, lostMoveStopsBefore=NG, lostMoveStops=OK,
                        wildGuardHoldsBefore=NG, wildGuardHolds=OK, someAllow='例がある'),
    'imports': dict(neverLooserBefore=NG, neverLooser=OK, pushStops=OK, guardHolds=OK, onlyAllowsDropped=OK,
                    hostHeldBefore=NG, hostHeld=OK, otherHostFree=OK, used='例がある'),
    'folders': dict(projectsApart=OK, neverSwallowBefore=NG, rootNotInsideBefore=NG, storeApartBefore=NG, inRootBefore=NG, showBefore=NG, storeBadBefore=NG, asAskedBefore=NG, allNow=OK, rootStartBefore=NG, used='例がある'),
    'copies': dict(neverCutOffBefore=NG, staysBefore=NG, unmergedBefore=NG, alone=OK, allNow=OK, used='例がある', usedDrop='例がある'),
    'search': dict(outsideAsksBefore=NG, insideFreeBefore=NG, bothNow=OK, ruleHeldBefore=NG, ruleHeld=OK, noRuleNoAsk=OK,
                   used='例がある'),
    'names': dict(landsBefore=NG, landsFencedBefore=NG, landsNow=OK, landsDeep=NG, used='例がある'),
}


def quint(job):
    n, (model, main, props, want) = job
    cmd = [*QUINT, 'verify', '--backend=tlc', f'--server-endpoint=localhost:{8860 + n}', f'--main={main}',
           f'{HERE}/quint/{model}.qnt', '--invariants', *props.split()]
    r = subprocess.run(cmd, capture_output=True, text=True, cwd=LOGS)
    out = r.stdout + r.stderr
    open(f'{LOGS}/{main}.{props.split()[0]}.log', 'w').write(out)
    count = re.findall(r'([\d,]+) distinct states found', out)
    depth = re.findall(r'depth of the complete state graph search is (\d+)', out)
    got = OK if r.returncode == 0 and depth else NG if re.search(r'violat', out, re.I) else '検査できない'
    size = f'{count[-1]}状態・全部' if got == OK and count else ''
    return line(main, props, got, want, size)


def alloy(job):
    model, name, want = job
    cmd = ['java', '-jar', ALLOY, 'exec', '-f', '-c', name, '-o', f'{LOGS}/{model}.{name}', f'{HERE}/alloy/{model}.als']
    r = subprocess.run(cmd, capture_output=True, text=True, cwd=LOGS)
    out = r.stdout + r.stderr
    open(f'{LOGS}/{model}.{name}.log', 'w').write(out)
    sat = 'UNSAT' not in out and 'SAT' in out
    if r.returncode != 0 or 'SAT' not in out:
        got = '検査できない'
    elif want == '例がある':
        got = '例がある' if sat else '例がない'
    else:
        got = NG if sat else OK
    return line(model, name, got, want, '')


def line(model, name, got, want, size):
    ok = got == want
    print(f"{'予定どおり' if ok else '予定と違う'}  {model:15} {got}  {name}  {size}", flush=True)
    return ok


names = set(sys.argv[1:])
pick = [j for j in enumerate(Q) if not names or j[1][0] in names]
als = [(m, n, w) for m, d in A.items() if not names or m in names for n, w in d.items()]
with ThreadPoolExecutor(3) as pool:
    done = [*pool.map(quint, pick), *pool.map(alloy, als)]
print(f'{sum(done)}/{len(done)} が予定どおり。記録: {LOGS}')
sys.exit(0 if all(done) else 1)
