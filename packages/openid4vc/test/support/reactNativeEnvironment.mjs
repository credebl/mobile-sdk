// Runs the SDK in Node: replaces the native modules, and loads rdf-canonize the way Metro does for React Native, which
// has no `crypto.subtle`. Import this before anything else.
import { mkdtempSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const dataPath = mkdtempSync(join(tmpdir(), 'mobile-sdk-test-'))

const stubs = {
  // The tests use the SDK classes, and render nothing
  react: `
    export const createContext = () => ({ Provider: () => null })
    export const [useCallback, useContext, useEffect, useMemo, useRef, useState] = Array(6).fill(() => undefined)`,
  'react/jsx-runtime': 'export const jsx = () => null; export const jsxs = jsx; export const Fragment = null',
  'react-native': `export const Platform = { OS: 'ios' }`,
  'expo-asset': 'export const Asset = {}',
  'expo-image': 'export const Image = {}',
  'expo-image-manipulator': 'export const ImageManipulator = {}; export const SaveFormat = {}',
  '@animo-id/expo-digital-credentials-api':
    'export const registerCredentials = async () => {}; export const sendResponse = () => {}',
  '@openwallet-foundation/askar-react-native': `export { askar } from '@openwallet-foundation/askar-nodejs'`,
  '@credo-ts/react-native': `
    import { agentDependencies as nodeDependencies, NodeFileSystem } from '@credo-ts/node'
    class FileSystem extends NodeFileSystem {
      constructor() {
        const path = ${JSON.stringify(dataPath)}
        super({ baseDataPath: path, baseCachePath: path, baseTempPath: path })
      }
    }
    export const agentDependencies = { ...nodeDependencies, FileSystem }
    export class SecureEnvironmentKeyManagementService {}`,
}

// The `react-native` field in the package.json of rdf-canonize 5
const rdfCanonizeReactNative = {
  './MessageDigest': './MessageDigest-webcrypto.js',
  './platform': './platform-browser.js',
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    // In the workspace the core package resolves to its TypeScript source. Use the build of the only part this package
    // imports: the index re-exports types as values, which bundlers accept and Node does not.
    if (specifier === '@credebl/ssi-mobile-core') {
      return nextResolve(new URL('../../../core/build/providers/recordUtils.mjs', import.meta.url).href, context)
    }
    if (specifier in stubs) return { url: `stub:${specifier}`, format: 'module', shortCircuit: true }
    if (context.parentURL?.startsWith('stub:'))
      return nextResolve(specifier, { ...context, parentURL: import.meta.url })
    if (specifier in rdfCanonizeReactNative && context.parentURL?.includes('/rdf-canonize@5')) {
      return nextResolve(rdfCanonizeReactNative[specifier], context)
    }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url.startsWith('stub:')) {
      return { format: 'module', source: stubs[url.slice('stub:'.length)], shortCircuit: true }
    }
    return nextLoad(url, context)
  },
})

const { getRandomValues } = globalThis.crypto
Object.defineProperty(globalThis, 'crypto', {
  configurable: true,
  value: { getRandomValues: getRandomValues.bind(globalThis.crypto) },
})
