// The done card's Tasks strip, as the Mac draws it (composer_card.rs
// render_done_tasks; docs/protocol/task-workspace.md, "On the phone and the
// website"): the user's tasks an agent finished here, which close when they
// archive the thread unless unticked, then each "Track: " follow-up, which a
// tick adds to Backlog. Only a row that carries `doneTasks` has one: its
// runner has Tasks on. Without it every follow-up stays a follow-up.

export type DoneTasks = {
  closes: { taskId: string; number: number; title: string; on: boolean }[];
  offers: { text: string; number?: number }[];
};

// A tick on its way: which row (closeKey or offerKey) and what it asked for.
export type TaskTick = { key: string; on: boolean };

export const closeKey = (taskId: string) => `close:${taskId}`;
export const offerKey = (row: string) => `offer:${row}`;

export type CloseRow = { taskId: string; key: string; on: boolean; words: string; state: string; tip: string };
export type OfferRow = { row: string; key: string; words: string; ticked: boolean; adding: boolean; added?: number; state?: string; tip: string };

export function doneTaskRows(next: string[], strip: DoneTasks | undefined, pickOne: boolean, pending?: TaskTick): { closes: CloseRow[]; offers: OfferRow[]; followUps: number[] } {
  const offered = new Map((pickOne ? [] : (strip?.offers ?? [])).map((o) => [o.text, o.number]));
  const closes = (strip?.closes ?? []).map((c): CloseRow => {
    const key = closeKey(c.taskId);
    const on = pending?.key === key ? pending.on : c.on;
    return {
      taskId: c.taskId,
      key,
      on,
      words: `Close #${c.number} ${c.title}`,
      state: on ? 'When you archive' : 'Stays open',
      tip: on ? 'Closes when you archive this thread. Untick to keep it open' : 'Stays open. Tick to close it when you archive this thread',
    };
  });
  const offers: OfferRow[] = [];
  for (const row of new Set(next)) {
    if (!offered.has(row)) continue;
    const key = offerKey(row);
    const added = offered.get(row);
    const adding = added === undefined && pending?.key === key;
    offers.push({
      row,
      key,
      words: `Track: ${row.replace(/^track:\s*/i, '').trim()}`,
      ticked: added !== undefined || adding,
      adding,
      ...(added !== undefined ? { added, state: `Added as #${added}` } : {}),
      tip: added !== undefined ? 'In Backlog on your Tasks page' : adding ? 'Adding to your tasks' : 'Add this to your tasks, in Backlog',
    });
  }
  const followUps = next.flatMap((row, i) => (offered.has(row) ? [] : [i]));
  return { closes, offers, followUps };
}
