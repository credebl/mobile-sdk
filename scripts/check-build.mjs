// Checks the built packages the way an app uses them. Run it after `pnpm build`.
// - Types: no errors in the published declarations without `skipLibCheck`. Errors of dependencies are ignored.
// - Modules: every import in the published files exists. Metro ignores a missing one, strict ESM loaders do not.
import { registerHooks } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const packages = ['core', 'didcomm', 'openid4vc']
const fail = (message) => {
  process.stderr.write(message)
  process.exitCode = 1
}
const buildFile = (name, file) => path.join(root, 'packages', name, 'build', file)

const { config } = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile)
const { options } = ts.convertCompilerOptionsFromJson(config.compilerOptions, root)
const program = ts.createProgram({
  rootNames: packages.map((name) => buildFile(name, 'index.d.mts')),
  options: {
    ...options,
    noEmit: true,
    skipLibCheck: false,
    paths: { '@credebl/ssi-mobile-core': [buildFile('core', 'index.d.mts')] },
  },
})
const errors = ts
  .getPreEmitDiagnostics(program)
  .filter(({ file }) => !file || !path.relative(root, file.fileName).startsWith('node_modules'))
if (errors.length > 0) {
  fail(ts.formatDiagnostics(errors, { ...ts.sys, getCanonicalFileName: (f) => f, getNewLine: () => '\n' }))
}

// Replaces the native modules, which do not load in Node
await import('../packages/openid4vc/test/support/reactNativeEnvironment.mjs')
const nativeModules = {
  '@hyperledger/anoncreds-react-native': 'export const anoncreds = {}',
  '@hyperledger/indy-vdr-react-native': 'export const indyVdr = {}',
}
registerHooks({
  resolve: (specifier, context, nextResolve) =>
    specifier in nativeModules
      ? { url: `native:${specifier}`, format: 'module', shortCircuit: true }
      : nextResolve(specifier, context),
  load: (url, context, nextLoad) =>
    url.startsWith('native:')
      ? { format: 'module', source: nativeModules[url.slice('native:'.length)], shortCircuit: true }
      : nextLoad(url, context),
})
for (const name of packages) {
  try {
    await import(buildFile(name, 'index.mjs'))
  } catch (error) {
    fail(`packages/${name}/build/index.mjs does not load: ${error.stack}\n`)
  }
}
