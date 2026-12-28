// このアプリを作る部分の一覧。部分どうしは、これを通して呼び合う。
import type { Core } from './common/core.ts';
import type { Actors } from './kiro/actors.ts';
import type { Guides } from './kiro/guides.ts';
import type { Models } from './kiro/models.ts';
import type { Permits } from './approvals/permits.ts';
import type { Projects } from './projects/projects.ts';
import type { Removal } from './projects/removal.ts';
import type { Places } from './projects/places.ts';
import type { SettingsKeeper } from './projects/settings.ts';
import type { Jobs } from './sessions/jobs.ts';
import type { Lead } from './sessions/lead.ts';
import type { MainSession } from './sessions/main.ts';
import type { Own } from './sessions/own.ts';
import type { Plans } from './sessions/plans.ts';
import type { Queue } from './sessions/queue.ts';
import type { Starts } from './sessions/starts.ts';
import type { Tasks } from './sessions/tasks.ts';
import type { Areas } from './changes/areas.ts';
import type { Undo } from './changes/undo.ts';
import type { Checks } from './changes/checks.ts';
import type { Agreements } from './changes/agreements.ts';
import type { Overview } from './overview.ts';

export interface Parts {
  core: Core;
  actors: Actors;
  permits: Permits;
  projects: Projects;
  removal: Removal;
  places: Places;
  settings: SettingsKeeper;
  guides: Guides;
  models: Models;
  main: MainSession;
  jobs: Jobs;
  lead: Lead;
  plans: Plans;
  own: Own;
  queue: Queue;
  starts: Starts;
  tasks: Tasks;
  areas: Areas;
  undo: Undo;
  checks: Checks;
  agreements: Agreements;
  overview: Overview;
}
