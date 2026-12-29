// 絵は、文字の横に添えるだけにする。絵だけで意味を伝えない。
import {
  Check,
  Circle,
  CircleAlert,
  CircleDot,
  LoaderCircle,
  MessageCircle,
  Minus,
} from 'lucide-react';
import type { ReactNode } from 'react';
import type { Mark } from '../../shared/tree.ts';

const ICON = {
  you: CircleDot,
  run: LoaderCircle,
  done: Check,
  new: MessageCircle,
  none: Circle,
  ng: CircleAlert,
  end: Minus,
};

/** 状態の印。色のほかに、形も変える */
export function StateIcon({ mark }: { mark: Mark | 'ng' | 'end' }): ReactNode {
  const Icon = ICON[mark];
  return <Icon className={`mark ${mark}`} size={16} aria-hidden="true" />;
}
