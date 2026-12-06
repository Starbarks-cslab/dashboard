export function eventCounts(events) {
  const counts = new Map()
  for (const event of events) counts.set(event.kind, (counts.get(event.kind) || 0) + 1)
  return [...counts].sort(([a], [b]) => a.localeCompare(b))
}

export function dailyEventTraffic(events, now, days = 30) {
  return eventTraffic(events, now, 'day', days).map(bucket => ({
    date: bucket.timestamp.slice(0, 10), count: bucket.count
  }))
}

export function eventTraffic(events, now, interval = 'minute', bucketCount = 30) {
  const bucketMs = { minute: 60000, hour: 3600000, day: 86400000 }[interval]
  if (!Number.isFinite(bucketMs)) throw new RangeError(`Unsupported traffic interval: ${interval}`)
  if (!Number.isInteger(bucketCount) || bucketCount < 1) throw new RangeError('Traffic bucket count must be a positive integer')
  if (!Number.isFinite(now.getTime())) throw new RangeError('Traffic end time must be a valid date')
  const end = Math.floor(now.getTime() / bucketMs) * bucketMs
  const start = end - (bucketCount - 1) * bucketMs
  const buckets = Array.from({ length: bucketCount }, (_, index) => ({
    timestamp: new Date(start + index * bucketMs).toISOString(),
    count: 0
  }))
  for (const event of events) {
    const time = Date.parse(event.timestamp)
    if (!Number.isFinite(time)) continue
    const index = Math.floor((time - start) / bucketMs)
    if (index >= 0 && index < bucketCount) buckets[index].count++
  }
  return buckets
}
