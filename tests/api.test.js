import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiError, authenticateAdmin, devicePath, flavorPath, modulePath, moduleThresholdPath, request } from '../src/api.js'

test('encodes device IDs and sends authenticated JSON', async () => {
  const original = globalThis.fetch
  globalThis.fetch = async (url, options) => {
    assert.equal(url, '/api/v1/devices/a%2Fb')
    assert.equal(options.headers['X-Card-Identifier'], 'admin')
    assert.equal(options.headers['Content-Type'], 'application/json')
    assert.deepEqual(JSON.parse(options.body), { name: 'Updated' })
    return new Response(JSON.stringify({ name: 'Updated' }), { status: 200 })
  }
  try {
    assert.deepEqual(await request('admin', devicePath('a/b'), {
      method: 'PUT', body: { name: 'Updated' }
    }), { name: 'Updated' })
  } finally {
    globalThis.fetch = original
  }
})

test('surfaces API errors and accepts empty deletion responses', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = async () => new Response('{"error":"permission_denied"}', { status: 403 })
    await assert.rejects(request('bad', '/users'), error =>
      error instanceof ApiError && error.status === 403 && /permission_denied/.test(error.message))
    globalThis.fetch = async () => new Response(null, { status: 204 })
    assert.equal(await request('admin', '/users/1', { method: 'DELETE' }), null)
  } finally {
    globalThis.fetch = original
  }
})

test('sign-in checks an administrator-only endpoint', async () => {
  const original = globalThis.fetch
  try {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, '/api/v1/users')
      assert.equal(options.headers['X-Card-Identifier'], 'user-card')
      return new Response('{"error":"permission_denied"}', { status: 403 })
    }
    await assert.rejects(authenticateAdmin('user-card'), error => error instanceof ApiError && error.status === 403)
    globalThis.fetch = async () => new Response('{"items":[]}', { status: 200 })
    await authenticateAdmin('admin-card')
  } finally {
    globalThis.fetch = original
  }
})

test('encodes both device and module IDs in threshold URLs', () => {
  assert.equal(flavorPath('a/b'), '/flavors/a%2Fb')
  assert.equal(modulePath('device/1', 'module #1'), '/devices/device%2F1/modules/module%20%231')
  assert.equal(moduleThresholdPath('device/1', 'module #1'),
    '/devices/device%2F1/modules/module%20%231/thresholds')
})
