// A short title for a task saved from a long bit of typing or dictation
// (tasks.create's autoTitle, docs/protocol/projects.md, "Tasks"). The app
// saves it at once with a rough title and all the text as its details; the
// small model writes a better title here, in the background, taking as long
// as it takes. A title changed meanwhile, by Mike or an agent, stays.
import type { Logger } from './log.ts';
import type { GenerateParams, ModelResult } from './models/index.ts';
import type { ProjectTask, TaskEdit } from './project-tasks-store.ts';
import { TASK_TITLE_MAX } from './project-task-limits.ts';
import { cleanTitle } from './runner/messages.ts';

const TASK_TITLE_SYSTEM = [
  'You title tasks in a to-do list. The text was often dictated, so it can ramble.',
  'Reply with the title only: 3 to 8 words saying what is to be done, starting with the verb when it is something to do.',
  'Write it as a person would say it, keeping small words like "the". Keep names, numbers and specific things exactly as written.',
  'Sentence case: a capital for the first word and for names only.',
  'No quotes, no full stop, no dashes, no emoji. Never mention tasks, titles or the person.',
  '',
  'Text: I need to register for the Acme drone photo offer so we can make some money from my pics.',
  'Title: Register for the Acme drone photo offer',
  '',
  'Text: remember the upload test keeps failing on CI, we should look at that before the release on Friday',
  'Title: Look into the failing upload test before Friday',
].join('\n');

export type TaskTitleDeps = {
  generate?: (p: GenerateParams) => Promise<ModelResult<string>>;
  find(id: string): ProjectTask | undefined;
  update(id: string, e: TaskEdit): ProjectTask;
  log: Logger;
  // The folder the task's project works in, for the private-folder check.
  cwd?(task: ProjectTask): string | undefined;
};

// The title it gave, or undefined when it left the task as it was.
export async function titleTask(d: TaskTitleDeps, task: ProjectTask): Promise<string | undefined> {
  const text = task.details?.trim();
  if (!d.generate || !text) return undefined;
  const res = await d.generate({ feature: 'task-titles', cwd: d.cwd?.(task), system: TASK_TITLE_SYSTEM, prompt: `Text: ${text.slice(0, 4000)}`, maxTokens: 300 });
  if (!res.ok) {
    d.log.info('task title kept', { taskId: task.id, reason: res.reason });
    return undefined;
  }
  const title = cleanTitle(res.value).replace(/\.$/, '');
  if (!title || title.length > TASK_TITLE_MAX) return undefined;
  const now = d.find(task.id);
  // Gone, renamed, or already this.
  if (!now || now.title !== task.title || now.title === title) return undefined;
  d.update(task.id, { title, rev: now.rev, by: 'librarian' });
  return title;
}
