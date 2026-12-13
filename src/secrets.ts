/**
 * The environment of a check: the Action's own, without the token it holds.
 * The checks need no credential; this keeps one out of what they print and read
 * from their environment. It is not a sandbox (docs/design/checks.md).
 */
export function withoutSecrets(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !CREDENTIALS.has(name)))
}

/** Values of every credential variable, for final output redaction. */
export function secretValues(env: NodeJS.ProcessEnv): string[] {
  const values: string[] = []
  for (const name of CREDENTIALS) {
    const value = env[name]
    if (typeof value === 'string' && value.length >= 4 && !values.includes(value)) values.push(value)
  }
  return values
}

/** Every environment variable that may hold a credential this Action is given. */
const CREDENTIALS = new Set(['GITHUB_TOKEN', 'GH_TOKEN', 'ACTIONS_RUNTIME_TOKEN', 'ACTIONS_ID_TOKEN_REQUEST_TOKEN'])
