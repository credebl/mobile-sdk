# @credebl/ssi-mobile-core

Core package for the CREDEBL Mobile SDK. Handles wallet initialization, DID operations, credential storage, key management, and React context integration.

See the [root README](../../README.md) for prerequisites and project-level setup.

---

## Installation

```bash
npm install @credebl/ssi-mobile-core @openwallet-foundation/askar-react-native@0.6.1
# or
yarn add @credebl/ssi-mobile-core @openwallet-foundation/askar-react-native@0.6.1
```

**iOS:**
```bash
cd ios && pod install
```

**Android** — ensure `minSdkVersion` >= 24 in `android/app/build.gradle`.

---

## API Reference

### Setup

#### `MobileSDKProvider`

Wrap your entire app with this provider. Every hook in this package must be used inside it.

```tsx
import { MobileSDKProvider } from '@credebl/ssi-mobile-core'

export default function App() {
  return (
    <MobileSDKProvider>
      {/* your app */}
    </MobileSDKProvider>
  )
}
```

---

#### `useMobileSDKInitializer()`

Initializes the SDK. Call this once on app startup, inside `MobileSDKProvider`.

```tsx
import { useEffect } from 'react'
import { useMobileSDKInitializer, ConsoleLogger, LogLevel } from '@credebl/ssi-mobile-core'

function AppInitializer() {
  const { initializeSDK, isInitialized } = useMobileSDKInitializer()

  useEffect(() => {
    if (!isInitialized) {
      initializeSDK({
        agentConfig: {
          label: 'My Wallet',
          logger: new ConsoleLogger(LogLevel.debug),
        },
        askarConfig: {
          id: 'my-wallet-id',
          key: 'my-wallet-key',
        },
        modules: {},
      })
    }
  }, [isInitialized])

  return null
}
```

| Return value | Type | Description |
|---|---|---|
| `initializeSDK` | `(options) => Promise<MobileSDK>` | Call with your config to start the SDK |
| `isInitialized` | `boolean` | `true` once the SDK is ready |
| `sdk` | `MobileSDK \| null` | The SDK instance after initialization |

---

#### `useMobileSDK()`

Access the SDK instance from any component inside `MobileSDKProvider`.

```tsx
import { useMobileSDK } from '@credebl/ssi-mobile-core'

function MyComponent() {
  const { sdk, isInitialized } = useMobileSDK()

  if (!isInitialized || !sdk) return <Text>Loading...</Text>

  return <Button title="Ready" onPress={() => console.log(sdk)} />
}
```

When using extra modules (like DIDComm), pass the module type:

```tsx
import { DidCommSDK } from '@credebl/ssi-mobile-didcomm'

type AppModules = { didcomm: DidCommSDK }

const { sdk } = useMobileSDK<AppModules>()
// sdk.modules.didcomm is now typed correctly
```

| Return value | Type | Description |
|---|---|---|
| `sdk` | `MobileSDK<T>` | The initialized SDK instance |
| `isInitialized` | `boolean` | `true` once the SDK is ready |
| `initialize` | `(sdk) => void` | Manually set the SDK (advanced use) |
| `shutdown` | `() => void` | Shut down the SDK |

---

#### `MobileSDK.AppProvider`

Provides the underlying `Agent` context and throws if the SDK is not initialized. It does **not** mount the
credential or generic-record providers itself. Mount those separately above the components that use record hooks.

```tsx
import type { ReactNode } from 'react'
import {
  CredentialsProvider,
  GenericRecordProvider,
  MobileSDK,
  MobileSDKProvider,
  useAgent,
} from '@credebl/ssi-mobile-core'

function RecordProviders({ children }: { children: ReactNode }) {
  const { agent } = useAgent()
  return (
    <CredentialsProvider agent={agent}>
      <GenericRecordProvider agent={agent}>{children}</GenericRecordProvider>
    </CredentialsProvider>
  )
}

function App() {
  return (
    <MobileSDKProvider>
      <MobileSDK.AppProvider>
        <RecordProviders>{/* record hooks work here */}</RecordProviders>
      </MobileSDK.AppProvider>
    </MobileSDKProvider>
  )
}
```

`useAgent()` returns `{ agent }` and must be used inside `MobileSDK.AppProvider`.

---

### DID Operations

All methods below are called on the `sdk` instance returned by `useMobileSDK()`.

#### `sdk.createDid(options)`

Create a new DID and store it in the wallet.

```tsx
// Create a did:key
const didRecord = await sdk.createDid({ method: 'key' })

// Create a did:jwk with a specific key type
const jwkDid = await sdk.createDid({
  method: 'jwk',
  options: { createKey: { type: { kty: 'OKP', crv: 'Ed25519' } } },
})
```

---

#### `sdk.getDids(options?)`

Retrieve DIDs that were created by this wallet.

```tsx
// Get all DIDs
const allDids = await sdk.getDids({})

// Filter by method
const keyDids = await sdk.getDids({ method: 'key' })

// Look up a specific DID
const specificDid = await sdk.getDids({ did: 'did:key:z6Mk...' })
```

---

#### `sdk.resolveDid({ did })`

Resolve a DID document — works for any DID, not just ones in the wallet.

```tsx
const result = await sdk.resolveDid({ did: 'did:key:z6Mk...' })
console.log(result.didDocument)
```

---

The SDK registers only the `did:key` and `did:jwk` resolvers. To verify credentials from a `did:web` issuer, or to use
a `did:web` holder DID, add the resolver in the `dids` option when you initialize the SDK:

```tsx
import { MobileSDK, WebDidResolver } from '@credebl/ssi-mobile-core'

await MobileSDK.initializeSDK({
  // agentConfig, askarConfig, modules
  dids: { resolvers: [new WebDidResolver()] },
})
```

Without it, credentials from a `did:web` issuer fail verification when they are received.

---

#### `sdk.addTagToDid({ did, tag, tagValue })`

Attach a custom tag to a DID record so you can look it up later.

```tsx
await sdk.addTagToDid({
  did: 'did:key:z6Mk...',
  tag: 'purpose',
  tagValue: 'authentication',
})

// Later, find it by tag
const dids = await sdk.getDids({ tag: 'purpose', tagValue: 'authentication' })
```

---

### Credential Storage

#### `sdk.deleteCredential({ id, format })`

Delete a stored credential by ID and format.

```tsx
import { CredentialRecord } from '@credebl/ssi-mobile-core'

await sdk.deleteCredential({
  id: 'credential-id',
  format: CredentialRecord.SdJwt, // or CredentialRecord.Mdoc / CredentialRecord.W3c
})
```

`CredentialRecord.W3c` covers both W3C data models: `W3cCredentialRecord` (VCDM 1.1) and `W3cV2CredentialRecord`
(VCDM 2.0). This also holds for `setTagsToCredential`, `getCredentialsByTag` and `getCredentials`.

---

#### `sdk.storeOpenIdCredential(credential: W3cCredentialRecord | W3cV2CredentialRecord | SdJwtVcRecord | MdocRecord)`

Manually store a credential record received via OpenID4VC.

```tsx
// credential is a W3cCredentialRecord, W3cV2CredentialRecord, SdJwtVcRecord, or MdocRecord
await sdk.storeOpenIdCredential(credential)
```

---

#### `sdk.setTagsToCredential({ credId, tags, format? })`

Attach custom tags to a credential for later filtering.

```tsx
await sdk.setTagsToCredential({
  credId: 'credential-id',
  tags: { status: 'active', issuer: 'university' },
})
```

---

#### `sdk.getCredentialsByTag({ tags, format? })`

Query credentials by their custom tags.

```tsx
const creds = await sdk.getCredentialsByTag({
  tags: { status: 'active' },
})

// Filter by format
const sdJwtCreds = await sdk.getCredentialsByTag({
  tags: { issuer: 'university' },
  format: CredentialRecord.SdJwt,
})
```

---

#### `sdk.getCredentials({ query?, format?, searchableTags? })`

List stored credentials with tag filters, free-text search and pagination. Without a `query` it returns a plain
array of records. With any query field set it returns a `{ data, pagination, filters? }` envelope.

```tsx
import { InvalidCredentialListQueryError } from '@credebl/ssi-mobile-core'

// No query: plain array
const all = await sdk.getCredentials()

// Filters and pagination: paginated envelope
const result = await sdk.getCredentials({
  query: {
    q: 'passport', // free-text search over tags and common record fields
    credentialType: 'IdentityCredential',
    vct: ['https://example.com/type-a', 'https://example.com/type-b'], // commas also accepted
    page: 1,
    pageSize: 20, // 1-100, defaults to 20
  },
  format: CredentialRecord.SdJwt, // omit to search all formats
})

result.data // serialized credential records
result.pagination // { page, pageSize, total, totalPages, hasNextPage, hasPreviousPage }
result.filters // echoed filters; q is trimmed, other values are copied as supplied

try {
  await sdk.getCredentials({ query: { pageSize: 1000 } })
} catch (error) {
  if (error instanceof InvalidCredentialListQueryError) showError(error.message)
}
```

Tag filters use the credential list field names (`credentialType`, `vct`, `docType`, `types`, `issuer`, `name`,
`reference`) plus a `tags` object for custom tags. `q` searches the configured tags (`credentialType`, `vct`,
`docType`, `types`, `name`, `reference`, `issuer` by default; override with `searchableTags`) and also falls back to
`id`, `name`, `reference`, `issuerId`, `issuer` and `JSON.stringify(credential)`. Empty and non-string tag values are
dropped before a tag query is written. The helpers behind this method (`buildCredentialTagQuery`,
`filterCredentialRecords`, `normalizeCredentialPagination`, `sanitizeCredentialTags`, `matchesCredentialSearch`,
`normalizeCredentialFilterValue`) are exported for apps that fetch records themselves.

---

### Generic Records

Use generic records to store arbitrary structured data in the wallet (e.g. app settings, user preferences, custom metadata).

#### `sdk.addGenericRecord({ content, tags?, id? })`

```tsx
const record = await sdk.addGenericRecord({
  content: { theme: 'dark', notifications: true },
  tags: { type: 'settings' },
})
console.log(record.id)
```

---

#### `sdk.getGenericRecord(id)`

```tsx
const record = await sdk.getGenericRecord(record.id)
```

---

#### `sdk.findGenericRecordsByQuery(query)`

```tsx
const records = await sdk.findGenericRecordsByQuery({ type: 'settings' })
```

---

#### `sdk.updateGenericRecord(record)`

```tsx
record.content.theme = 'light'
await sdk.updateGenericRecord(record)
```

---

#### `sdk.deleteGenericRecord(id)`

```tsx
await sdk.deleteGenericRecord(record.id)
```

---

### Wallet Management

#### `sdk.exportWallet(exportToStore)`

Export the wallet to a different storage location (useful for backup).

```tsx
await sdk.exportWallet({
  id: 'backup-wallet-id',
  key: 'backup-wallet-key',
  database: { type: 'sqlite', config: { path: '/path/to/backup/file' } },
})
```

---

### Key Management

#### Register an additional KMS backend

Askar remains the default backend for storage and key operations. Applications can register additional
[Credo KMS backends](https://credo.js.org/) during SDK initialization and select them explicitly per operation.

```tsx
import { SecureEnvironmentKeyManagementService } from '@credo-ts/react-native'

initializeSDK({
  // existing agentConfig, askarConfig, and modules
  keyManagement: {
    backends: [new SecureEnvironmentKeyManagementService()],
  },
})
```

The example backend requires the optional `@animo-id/expo-secure-environment` peer dependency and supports only
P-256 key creation and ES256 signing. Registering a backend does not by itself make a key hardware-backed; that
property is determined by the backend's native implementation and device capabilities.

To create a DID using a non-default backend, first create its key with that backend and then supply the returned
`keyId` when creating the DID. This works around current Credo registrar options, which do not accept a backend on
the single-call DID creation path.

```tsx
const key = await sdk.createKey({
  backend: 'secureEnvironment',
  type: { kty: 'EC', crv: 'P-256' },
})

const did = await sdk.createDid({
  method: 'jwk',
  options: { keyId: key.keyId },
})
```

`did:key` and `did:jwk` are immutable. Key rotation after device replacement requires a DID method and registrar
that support DID updates.

#### `sdk.createKey(options)`

Create a cryptographic key pair stored in the wallet.

```tsx
const keyPair = await sdk.createKey({
  type: { kty: 'OKP', crv: 'Ed25519' },
})
console.log(keyPair.keyId)
```

---

#### `sdk.signData(options)`

Sign data with a key from the wallet.

```tsx
const { signature } = await sdk.signData({
  keyId: keyPair.keyId,
  algorithm: 'EdDSA',
  data: new Uint8Array([1, 2, 3]),
})
```

---

#### `sdk.verifyData(options)`

Verify that a signature was produced by a given key.

```tsx
const verification = await sdk.verifyData({
  key: { keyId: keyPair.keyId },
  algorithm: 'EdDSA',
  data: new Uint8Array([1, 2, 3]),
  signature,
})

const isValid = verification.verified
if (verification.verified) {
  console.log(verification.publicJwk)
}
```

---

#### `sdk.createJwsCompact({ header, payload, keyId })`

Create a compact JWS (JSON Web Signature) token.

```tsx
const jws = await sdk.createJwsCompact({
  header: { alg: 'EdDSA' },
  payload: { sub: 'user-123', iat: Math.floor(Date.now() / 1000) },
  keyId: keyPair.keyId,
})
```

---

### React Hooks — Credential Records

These hooks give real-time reactive access to credentials stored in the wallet. They update automatically when credentials are added, updated, or deleted.

> In addition to `MobileSDK.AppProvider`, these hooks require the matching record provider above them in the tree
> (for example `CredentialsProvider` or `GenericRecordProvider`).

#### `useW3cCredentialRecords()`

Subscribe to all W3C VCDM 1.1 credential records. VCDM 2.0 records have their own hook, `useW3cV2CredentialRecords`.

```tsx
import { useW3cCredentialRecords } from '@credebl/ssi-mobile-core'

const { w3cCredentialRecords, isLoading } = useW3cCredentialRecords()
```

#### `useW3cCredentialRecordById(id)`

```tsx
const record = useW3cCredentialRecordById('record-id')
```

---

#### `useW3cV2CredentialRecords()`

Subscribe to all W3C VCDM 2.0 credential records. Its provider, `W3cV2CredentialRecordProvider`, is part of
`CredentialsProvider`.

```tsx
import { useW3cV2CredentialRecords } from '@credebl/ssi-mobile-core'

const { w3cV2CredentialRecords, isLoading } = useW3cV2CredentialRecords()
```

#### `useW3cV2CredentialRecordById(id)`

```tsx
const record = useW3cV2CredentialRecordById('record-id')
```

---

#### `useSdJwtVcRecords()`

Subscribe to all SD-JWT credential records.

```tsx
import { useSdJwtVcRecords } from '@credebl/ssi-mobile-core'

const { sdJwtVcRecords, isLoading } = useSdJwtVcRecords()
```

#### `useSdJwtVcRecordById(id)`

```tsx
const record = useSdJwtVcRecordById('record-id')
```

---

#### `useMdocRecords()`

Subscribe to all mDoc credential records.

```tsx
import { useMdocRecords } from '@credebl/ssi-mobile-core'

const { mdocRecords, isLoading } = useMdocRecords()
```

#### `useMdocRecordById(id)`

```tsx
const record = useMdocRecordById('record-id')
```

---

#### `useGenericRecords(options?)`

Subscribe to generic records, with optional tag filtering.

```tsx
import { useGenericRecords } from '@credebl/ssi-mobile-core'

const { genericRecords, isLoading } = useGenericRecords({
  filterByTagKey: 'type',
  filterByTags: { type: 'settings' },
})
```

#### `useGenericRecordById(id)`

```tsx
const record = useGenericRecordById('record-id')
```

---

### Wallet Utilities

These are standalone functions — no hook or SDK instance needed.

#### `isWalletPinCorrect(storeConfig)`

Check if a wallet key is correct before opening. Useful for PIN verification screens.

```tsx
import { isWalletPinCorrect } from '@credebl/ssi-mobile-core'

const isCorrect = await isWalletPinCorrect({
  id: 'wallet-id',
  key: 'entered-pin',
})
```

---

#### `isWalletImportable(storeConfig, importFromStore)`

Check whether a wallet backup file can be imported before attempting the import.

```tsx
import { isWalletImportable } from '@credebl/ssi-mobile-core'

const canImport = await isWalletImportable(
  { id: 'new-wallet', key: 'new-wallet-key' },
  {
    id: 'backup-wallet',
    key: 'backup-key',
    database: { type: 'sqlite', config: { path: '/path/to/backup' } },
  }
)
```

---

#### `importWalletToStore(storeConfig, importFromStore)`

Import a wallet from a backup file.

```tsx
import { importWalletToStore } from '@credebl/ssi-mobile-core'

await importWalletToStore(
  { id: 'new-wallet', key: 'new-wallet-key' },
  {
    id: 'backup-wallet',
    key: 'backup-key',
    database: { type: 'sqlite', config: { path: '/path/to/backup' } },
  }
)
```
