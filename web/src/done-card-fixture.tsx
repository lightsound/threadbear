// The done card's Tasks strip on sample rows with no backend
// (web/done-card-fixture.html), for checking its layout on a wide and a
// narrow window. A tick shows as it would while on its way. ?dark=1 for
// the dark look. Dev only.
import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { doneTaskRows, type DoneTasks, type TaskTick } from './done-tasks';
import { DoneTasksStrip } from './done-tasks-view';
import './styles.css';

const next = ['Track: Turn on import sorting in CI', 'Rename the helper file', 'Track: Write the popup pages for the next release and check every one on a narrow phone screen'];
const strip: DoneTasks = {
  closes: [
    { taskId: 't5', number: 5, title: 'Relay keys', on: true },
    { taskId: 't9', number: 9, title: 'Make uploads resume after a crash, from the last good chunk, on every platform', on: false },
  ],
  offers: [{ text: next[0]!, number: 12 }, { text: next[2]! }],
};

if (new URLSearchParams(location.search).get('dark') === '1') document.documentElement.dataset.theme = 'dark';

function Card() {
  const [pending, setPending] = useState<TaskTick>();
  const rows = doneTaskRows(next, strip, false, pending);
  return (
    <section className="card" style={{ margin: 16 }}>
      <h2>
        Done
        <button className="btn plain" style={{ marginLeft: 'auto' }}>
          Archive
        </button>
      </h2>
      <DoneTasksStrip closes={rows.closes} offers={rows.offers} busy={false} onClose={(c) => setPending({ key: c.key, on: !c.on })} onOffer={(o) => setPending({ key: o.key, on: true })} />
      <div className="choices">
        <div className="loose-label">Or carry on</div>
        {rows.followUps.map((i) => (
          <button key={i} className="choice">
            <span className="radio check" />
            <span>{next[i]}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <main className="thread" style={{ maxWidth: 760 }}>
      <Card />
    </main>
  </StrictMode>,
);
