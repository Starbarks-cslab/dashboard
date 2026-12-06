import test from 'node:test'
import assert from 'node:assert/strict'
import { deviceActivity, eventPresentation } from '../src/activity.js'

test('distinguishes successful operations from faults and failures without guessing unknown kinds', () => {
  for (const kind of ['dispenseSucceeded', 'refillConfirmed', 'faultCleared']) {
    assert.equal(eventPresentation(kind).severity, 'success')
  }
  for (const kind of ['dispenseFailed', 'faultRaised']) {
    assert.equal(eventPresentation(kind).severity, 'error')
  }
  assert.deepEqual(eventPresentation('newEvent'), {
    label: 'newEvent', severity: 'info', icon: 'pi pi-info-circle'
  })
})

test('merges warning transitions into newest-first activity with distinct keys and severities', () => {
  const events = [{ eventId: '1', kind: 'dispenseFailed', fault: 'jam', timestamp: '2026-12-06T09:00:00Z' }]
  const warnings = [
    { id: 1, type: 'lowStock', status: 'active', message: 'Low stock', timestamp: '2026-12-06T10:00:00Z' },
    { id: 2, type: 'lowStock', status: 'RESOLVED', timestamp: '2026-12-06T11:00:00Z' },
    { id: 3, type: 'lowStock', status: 'other', timestamp: '2026-12-06T08:00:00Z' }
  ]
  const activity = deviceActivity(events, warnings)
  assert.deepEqual(activity.map(entry => [entry.key, entry.severity]), [
    ['warning-2', 'success'], ['warning-1', 'warn'], ['event-1', 'error'], ['warning-3', 'info']
  ])
  assert.equal(activity[1].message, 'Low stock')
  assert.equal(activity[2].fault, 'jam')
  assert.equal(activity[1].source, 'Warning transition')
  assert.equal(activity[2].source, 'Operation')
  assert.equal(events.length, 1)
  assert.equal(warnings.length, 3)
  assert.deepEqual(deviceActivity([], []), [])
})
