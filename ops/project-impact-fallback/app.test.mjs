import test from 'node:test';
import assert from 'node:assert/strict';
import { statusFor, publicSnapshot, renderSnapshot } from './app.mjs';
const now = Date.parse('2026-12-31T12:05:00Z');
const status = { schemaVersion: 1, checkedAt: '2026-12-31T12:00:00Z', state: 'outage' };
const release = {
  schemaVersion: 1,
  audience: 'public',
  releaseId: 'synthetic-release',
  reviewedAt: '2026-12-31T12:00:00Z',
  expiresAt: '2027-01-01T00:00:00Z',
  snapshot: {
    schemaVersion: 1,
    range: { from: '2026-01-01', to: '2026-01-31' },
    generatedAt: '2026-12-31T11:59:00Z',
    lastReviewedAt: '2026-12-30T10:00:00Z',
    indicators: [
      {
        code: 'sales',
        version: 1,
        name: 'Synthetic sales',
        unit: 'KES',
        aggregation: 'sum',
        summary: '0.0000',
        observed: 1,
        missing: 0,
        lastPeriod: '2026-01-31',
      },
    ],
  },
};
test('health is unknown without fresh, valid verdict; outage is explicitly dated', () => {
  assert.equal(statusFor(null, now).state, 'unknown');
  assert.equal(statusFor(status, now).state, 'outage');
  assert.equal(statusFor(status, now + 600000).state, 'unknown');
  assert.equal(statusFor({ ...status, checkedAt: '2027-01-01T00:00:00Z' }, now).state, 'unknown');
  assert.equal(statusFor({ ...status, state: 'maybe' }, now).state, 'unknown');
});
test('rejects partner/private, expired, unexpected and oversized fields', () => {
  assert.equal(publicSnapshot(release, now), release);
  assert.equal(publicSnapshot({ ...release, audience: 'partner' }, now), null);
  assert.equal(publicSnapshot({ ...release, private: true }, now), null);
  assert.equal(publicSnapshot(release, Date.parse(release.expiresAt)), null);
  assert.equal(publicSnapshot({ ...release, expiresAt: '2027-02-01T00:00:00Z' }, now), null);
  const invalid = structuredClone(release);
  invalid.snapshot.indicators[0].phone = 'private';
  assert.equal(publicSnapshot(invalid, now), null);
});
test('expired data is removed, rather than left visible', () => {
  const elements = {
    snapshot: {
      children: [1],
      replaceChildren() {
        this.children = [];
      },
    },
    'snapshot-status': { textContent: '' },
  };
  const doc = { getElementById: (key) => elements[key] };
  renderSnapshot(doc, release, Date.parse(release.expiresAt));
  assert.equal(elements.snapshot.children.length, 0);
  assert.match(elements['snapshot-status'].textContent, /No current approved public snapshot/);
});
