import test from 'node:test'
import assert from 'node:assert/strict'
import { dailyEventTraffic, eventCounts, eventTraffic } from '../src/statistics.js'

test('counts all recorded events by type', () => {
  assert.deepEqual(eventCounts([
    { kind: 'faultRaised' }, { kind: 'dispenseSucceeded' }, { kind: 'faultRaised' }
  ]), [['dispenseSucceeded', 1], ['faultRaised', 2]])
  assert.deepEqual(eventCounts([]), [])
})

test('defaults traffic to 30 minute buckets and handles exact UTC boundaries', () => {
  const events = [
    { timestamp: '2026-12-06T11:30:59.999Z' },
    { timestamp: '2026-12-06T11:31:00Z' },
    { timestamp: '2026-12-06T12:00:00Z' },
    { timestamp: '2026-12-06T13:00:30+01:00' },
    { timestamp: '2026-12-06T12:01:00Z' },
    { timestamp: 'invalid' }
  ]
  const buckets = eventTraffic(events, new Date('2026-12-06T12:00:30Z'))
  assert.equal(buckets.length, 30)
  assert.deepEqual(buckets[0], { timestamp: '2026-12-06T11:31:00.000Z', count: 1 })
  assert.deepEqual(buckets[29], { timestamp: '2026-12-06T12:00:00.000Z', count: 2 })
  assert.equal(buckets.reduce((total, bucket) => total + bucket.count, 0), 3)
})

test('changes hour and day windows while retaining empty buckets across UTC midnight', () => {
  const now = new Date('2026-12-06T00:15:00Z')
  const events = [
    { timestamp: '2026-12-04T19:00:00Z' },
    { timestamp: '2026-12-05T23:59:59Z' },
    { timestamp: '2026-12-06T00:00:00Z' }
  ]
  const hours = eventTraffic(events, now, 'hour')
  assert.deepEqual(hours[0], { timestamp: '2026-12-04T19:00:00.000Z', count: 1 })
  assert.deepEqual(hours[28], { timestamp: '2026-12-05T23:00:00.000Z', count: 1 })
  assert.deepEqual(hours[29], { timestamp: '2026-12-06T00:00:00.000Z', count: 1 })
  assert.equal(hours[1].count, 0)
  const days = eventTraffic(events, now, 'day')
  assert.equal(days[0].timestamp, '2026-11-07T00:00:00.000Z')
  assert.deepEqual(days.slice(-3).map(bucket => bucket.count), [1, 1, 1])
  assert.ok(eventTraffic([], now).every(bucket => bucket.count === 0))
})

test('rejects unsupported traffic intervals and invalid window arguments', () => {
  const now = new Date('2026-12-06T12:00:00Z')
  assert.throws(() => eventTraffic([], now, 'week'), RangeError)
  assert.throws(() => eventTraffic([], now, 'minute', 0), RangeError)
  assert.throws(() => eventTraffic([], new Date('invalid')), RangeError)
})

test('buckets only events in the displayed UTC days', () => {
  const events = [
    { timestamp: '2026-12-04T23:59:59Z' },
    { timestamp: '2026-12-05T00:00:00Z' },
    { timestamp: '2026-12-06T01:00:00+01:00' },
    { timestamp: '2026-12-06T23:59:59Z' },
    { timestamp: '2026-12-07T00:00:00Z' },
    { timestamp: 'invalid' }
  ]
  assert.deepEqual(dailyEventTraffic(events, new Date('2026-12-06T12:00:00Z'), 2), [
    { date: '2026-12-05', count: 1 }, { date: '2026-12-06', count: 2 }
  ])
})
