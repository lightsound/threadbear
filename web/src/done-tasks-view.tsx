// The done card's Tasks strip on the website (done-tasks.ts says what's in it).
import type { CloseRow, OfferRow } from './done-tasks';

export function DoneTasksStrip({ closes, offers, busy, onClose, onOffer }: { closes: CloseRow[]; offers: OfferRow[]; busy: boolean; onClose: (c: CloseRow) => void; onOffer: (o: OfferRow) => void }) {
  if (!closes.length && !offers.length) return null;
  return (
    <div className="choices done-tasks">
      <div className="loose-label">Tasks</div>
      {closes.map((c) => (
        <button key={c.key} className={`choice task-row ${c.on ? 'on' : ''}`} disabled={busy} title={c.tip} onClick={() => onClose(c)}>
          <span className="radio check" />
          <span className="task-words">{c.words}</span>
          <span className="task-state">{c.state}</span>
        </button>
      ))}
      {offers.map((o) => (
        <button key={o.key} className={`choice task-row ${o.ticked ? 'on' : ''} ${o.added !== undefined ? 'added' : ''}`} disabled={o.ticked || busy} title={o.tip} onClick={() => onOffer(o)}>
          <span className="radio check" />
          <span className="task-words">{o.words}</span>
          {o.adding ? (
            <span className="task-state">
              <span className="spinner" />
            </span>
          ) : o.state ? (
            <span className="task-state">{o.state}</span>
          ) : null}
        </button>
      ))}
    </div>
  );
}
