// The done card's Tasks strip on the website, in the Mac's words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeKey, doneTaskRows, offerKey, type DoneTasks } from './done-tasks.ts';

const next = ['Track: Turn on import sorting in CI', 'Rename the helper file', 'TRACK:  Check the bank'];
const strip: DoneTasks = {
  closes: [{ taskId: 't1', number: 5, title: 'Relay keys', on: true }],
  offers: [{ text: next[0]!, number: 12 }, { text: next[2]! }],
};

test('closes and offers read as on the Mac, and the rest stay follow-ups', () => {
  const { closes, offers, followUps } = doneTaskRows(next, strip, false);
  assert.deepEqual(closes.map((c) => [c.words, c.state, c.on]), [['Close #5 Relay keys', 'When you archive', true]]);
  assert.deepEqual(offers.map((o) => [o.words, o.ticked, o.state]), [['Track: Turn on import sorting in CI', true, 'Added as #12'], ['Track: Check the bank', false, undefined]]);
  assert.deepEqual(followUps, [1]);
});

test('a tick on its way shows at once', () => {
  const unticking = doneTaskRows(next, strip, false, { key: closeKey('t1'), on: false });
  assert.deepEqual([unticking.closes[0]!.on, unticking.closes[0]!.state], [false, 'Stays open']);
  const adding = doneTaskRows(next, strip, false, { key: offerKey(next[2]!), on: true });
  assert.deepEqual([adding.offers[1]!.ticked, adding.offers[1]!.adding, adding.offers[1]!.tip], [true, true, 'Adding to your tasks']);
});

test('without a strip, or on a pick-one card, every row is a follow-up', () => {
  assert.deepEqual(doneTaskRows(next, undefined, false), { closes: [], offers: [], followUps: [0, 1, 2] });
  const pickOne = doneTaskRows(next, strip, true);
  assert.deepEqual([pickOne.offers, pickOne.followUps, pickOne.closes.length], [[], [0, 1, 2], 1]);
});
