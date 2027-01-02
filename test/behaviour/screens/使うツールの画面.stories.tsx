import { meta, scenario } from './scenario.tsx';

export default { ...meta, title: 'ふるまい/使うツールの画面' };

export const まだ選んでいなければ_ツールを選ぶ窓が出る = scenario(
  '使うツールの画面',
  'まだ選んでいなければ、ツールを選ぶ窓が出る',
);
export const 選ぶまで_窓はEscでは閉じない = scenario(
  '使うツールの画面',
  '選ぶまで、窓はEscでは閉じない',
);
export const 窓では_このPCにないツールは選べない = scenario(
  '使うツールの画面',
  '窓では、このPCにないツールは選べず、あるツールが初めから選ばれている',
);
export const 前の版から使っている時は_そろうことを窓で伝える = scenario(
  '使うツールの画面',
  '前の版から使っている時は、個別に選んだツールがそろうことを窓で伝える',
);
export const 初めて使う時は_前の版のことを窓に出さない = scenario(
  '使うツールの画面',
  '初めて使う時は、前の版のことを窓に出さない',
);
export const 選んであれば_窓は出ない = scenario('使うツールの画面', '選んであれば、窓は出ない');
export const アプリ設定で_使うツールを変える = scenario(
  '使うツールの画面',
  'アプリ設定で、使うツールを変える',
);
export const アプリ設定で変えるのをやめると_何も伝わらない = scenario(
  '使うツールの画面',
  'アプリ設定で変えるのをやめると、何も伝わらない',
);
export const 詳細とプロジェクト設定には_ツールを選ぶ欄がない = scenario(
  '使うツールの画面',
  '詳細とプロジェクト設定には、ツールを選ぶ欄がない',
);
export const ClaudeCodeを選んであると_ClaudeCode向けの文言になる = scenario(
  '使うツールの画面',
  'Claude Codeを選んであると、Claude Code向けの文言になり、使えない項目は出ない',
);
export const Kiroを選んであると_Kiro向けの文言になる = scenario(
  '使うツールの画面',
  'Kiroを選んであると、Kiro向けの文言になる',
);
export const ClaudeCodeを選んであると_既定のモデルにAutoは出ない = scenario(
  '使うツールの画面',
  'Claude Codeを選んであると、既定のモデルに、Kiroだけの「Auto」は出ない',
);
export const ClaudeCodeを選んであると_詳細でエージェントを選べる = scenario(
  '使うツールの画面',
  'Claude Codeを選んであると、詳細で .claude/agents のエージェントを選べる',
);
export const ClaudeCodeを選んであると_置く所はclaudeの中だと分かる = scenario(
  '使うツールの画面',
  'Claude Codeを選んであると、保存した指示とスキルを置く所は、.claude の中だと分かる',
);
export const ClaudeCodeのsettingsを_中身を見てから取り込む = scenario(
  '使うツールの画面',
  'Claude Codeのsettings.jsonを、中身と使えない項目を見てから取り込む',
);
export const 選んだツールがPCになければ_アプリ設定で先に伝える = scenario(
  '使うツールの画面',
  '選んだツールがPCになければ、止まることをアプリ設定で先に伝える',
);
export const ClaudeCodeのhooksは_初めはオフで_窓で確かめてからオンにする = scenario(
  '使うツールの画面',
  'Claude Codeのhooksは、初めはオフで、何が起きるかを窓で確かめてからオンにする',
);
