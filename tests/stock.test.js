import test from 'node:test'
import assert from 'node:assert/strict'
import { deviceCapsules, moduleCapsules } from '../src/stock.js'

test('estimates whole capsules using the server low-stock formula, including sensor tolerance', () => {
  const module = { weightGrams: 20, unitWeight: 10, sensorTolerance: 0.5 }
  assert.equal(moduleCapsules(module), 1)
  assert.equal(moduleCapsules({ ...module, weightGrams: 20.5 }), 2)
  assert.equal(moduleCapsules({ ...module, weightGrams: 0 }), 0)
  assert.equal(moduleCapsules({ ...module, weightGrams: 0.2 }), 0)
  assert.equal(moduleCapsules({ ...module, sensorTolerance: 0 }), 2)
})

test('keeps missing or invalid measurements and unit weights unknown', () => {
  const module = { weightGrams: 20, unitWeight: 10, sensorTolerance: 0.5 }
  for (const value of [null, undefined, NaN, Infinity, -1, '20']) {
    assert.equal(moduleCapsules({ ...module, weightGrams: value }), null)
  }
  for (const value of [0, -1, null, undefined, Infinity]) {
    assert.equal(moduleCapsules({ ...module, unitWeight: value }), null)
  }
  assert.equal(moduleCapsules({ ...module, sensorTolerance: null }), null)
  assert.equal(moduleCapsules({ ...module, sensorTolerance: -1 }), null)
})

test('totals modules separately and identifies partial and fully unknown device stock', () => {
  const module = { weightGrams: 20.5, unitWeight: 10, sensorTolerance: 0.5 }
  const unknown = { ...module, weightGrams: null }
  assert.deepEqual(deviceCapsules([module, { ...module, unitWeight: 5 }]), { count: 6, unknownModules: 0 })
  assert.deepEqual(deviceCapsules([module, unknown]), { count: 2, unknownModules: 1 })
  assert.deepEqual(deviceCapsules([unknown]), { count: null, unknownModules: 1 })
  assert.deepEqual(deviceCapsules([{ ...module, weightGrams: 0 }]), { count: 0, unknownModules: 0 })
  assert.deepEqual(deviceCapsules([]), { count: 0, unknownModules: 0 })
})
