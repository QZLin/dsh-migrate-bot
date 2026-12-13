import { test } from 'node:test'
import assert from 'node:assert/strict'
import { secretValues, withoutSecrets } from '../../src/secrets.ts'

test('the environment of a check holds no token the Action was given', () => {
  const env = {
    PATH: '/bin',
    GITHUB_TOKEN: 'gh-token',
    GH_TOKEN: 'gh-token',
    ACTIONS_RUNTIME_TOKEN: 'runtime',
  }
  assert.deepEqual(withoutSecrets(env), { PATH: '/bin' })
})

test('every credential value is collected for redaction, and short ones are not', () => {
  assert.deepEqual(secretValues({ GITHUB_TOKEN: 'gh-token', GH_TOKEN: 'abc' }), ['gh-token'])
})
