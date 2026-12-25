import assert from 'node:assert/strict'
import test from 'node:test'

const native = Object.getOwnPropertyDescriptor(String.prototype, 'isWellFormed')
const load = (id) => import(`../build/polyfills.mjs?${id}`)

test('adds String.prototype.isWellFormed when the engine does not have it', async (t) => {
  t.after(() => Object.defineProperty(String.prototype, 'isWellFormed', native))
  Reflect.deleteProperty(String.prototype, 'isWellFormed')
  await load('missing')

  assert.equal('Asha 😀 é'.isWellFormed(), true)
  assert.equal(''.isWellFormed(), true)
  assert.equal('\ud800'.isWellFormed(), false)
  assert.equal('a\udc00b'.isWellFormed(), false)
  assert.equal(Object.keys(String.prototype).length, 0)
})

test('keeps the method of the engine', async () => {
  await load('present')
  assert.equal(String.prototype.isWellFormed, native.value)
})
