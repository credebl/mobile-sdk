# CREDEBL Mobile SDK

The CREDEBL Mobile SDK is a React Native SDK for adding **Self-Sovereign Identity (SSI)** capabilities to your app — letting users hold, present, and exchange verifiable digital credentials without relying on a central authority.

> **What is SSI?** Think of it like a digital wallet for verified documents. Instead of a company storing your data on a server, you hold your own credentials (e.g. a government-issued ID or a university diploma) on your phone and share only what's needed — with no middleman.

## Packages

| Package | Description | Version |
|---|---|---|
| [`@credebl/ssi-mobile-core`](./packages/core/README.md) | Core SDK — wallet setup, DID operations, credential storage, key management | [![npm](https://img.shields.io/npm/v/@credebl/ssi-mobile-core.svg)](https://npmjs.com/package/@credebl/ssi-mobile-core) |
| [`@credebl/ssi-mobile-didcomm`](./packages/didcomm/README.md) | DIDComm protocol — connections, credentials, proofs, messaging | [![npm](https://img.shields.io/npm/v/@credebl/ssi-mobile-didcomm.svg)](https://npmjs.com/package/@credebl/ssi-mobile-didcomm) |
| [`@credebl/ssi-mobile-openid4vc`](./packages/openid4vc/README.md) | OpenID4VC — credential issuance and presentation via QR/deep link | [![npm](https://img.shields.io/npm/v/@credebl/ssi-mobile-openid4vc.svg)](https://npmjs.com/package/@credebl/ssi-mobile-openid4vc) |

> **`@credebl/digilocker-mobile` has moved.** It is no longer part of this repository: it lives in `sovio-id/wallet-sdk`,
> with its git history, and is published as `@sovio-id/digilocker-mobile`. Install that package instead.

---

## Prerequisites

### Compatibility

Use the same version of all `@credebl/ssi-mobile-*` packages, with the native bindings of its row. Newer bindings are not
compatible with the Credo version of the SDK.

| SDK | Credo | `askar-react-native` | `anoncreds-react-native` ¹ | `indy-vdr-react-native` ¹ | React Native (iOS) | React Native with DIDComm (iOS) |
|---|---|---|---|---|---|---|
| Next release | 0.7.4 | 0.6.1 | 0.4.1 | 0.3.0 | >= 0.76, < 0.87 | >= 0.76, < 0.84 |
| 2.3.0 | 0.7.4 | 0.6.0 | 0.4.0 | 0.3.0 | >= 0.76, < 0.84 | >= 0.76, < 0.84 |
| 2.2.0, 2.2.1 | 0.7.0 | 0.6.0 | 0.4.0 | 0.3.0 | >= 0.76, < 0.84 | >= 0.76, < 0.84 |
| 2.1.0 to 2.1.2 | 0.6.2 | 0.4.3 | 0.3.4 | 0.2.3 | >= 0.76, < 0.84 | >= 0.76, < 0.84 |

¹ Only for `ssi-mobile-didcomm`.

SDK 2.3.0 is aligned with CREDEBL Platform 2.3.0 and agent-controller 2.3.3 (minimum 2.3.0).

The upper limits come from the native bindings on iOS. React Native 0.84 removes the legacy bridge that older bindings
need to load, and 0.87 removes the class they are compiled with. They apply to older releases too, although those
declare `>=0.76`.

React Native and Expo versions with the next release:

| React Native | Expo SDK | core, openid4vc | didcomm | Checked on an iOS simulator |
|---|---|---|---|---|
| 0.81 | 54 | Yes | Expected | 0.81.6, OpenID4VC, with askar 0.6.0 |
| 0.83 | 55 | Yes | Yes | 0.83.10, OpenID4VC; the DIDComm bindings load |
| 0.85 | 56 | Expected | No | Not checked |
| 0.86 | 57 | Yes | No | 0.86.3, OpenID4VC; `indy-vdr-react-native` does not load |
| 0.88 | 58 | No | No | 0.88.1, `askar-react-native` 0.6.0 does not compile (0.6.1 uses the same class) |

"Expected" follows from the source of the bindings and React Native. Android, and React Native versions below 0.81, were
not checked.

- **React Native 0.84 and later need `@openwallet-foundation/askar-react-native` 0.6.1.** With 0.6.0 the app builds, but
  stops at startup with `Unable to install the turboModule: askar`.
- **React Native 0.81** does not transform static class blocks by default, and Metro fails on `@sd-jwt/core`. Add
  `@babel/plugin-transform-class-static-block` to the `plugins` of your `babel.config.js`.
- **Expo:** `ssi-mobile-openid4vc` uses `expo-asset`, `expo-image` and `expo-image-manipulator`. Make your app resolve
  the versions of its own Expo SDK (`npx expo install --check`), with `overrides` or `resolutions` if needed. Another
  version can crash the app at startup.

### React Native CLI

- Node.js >= 20
- React Native >= 0.76, see [compatibility](#compatibility)
- Xcode (for iOS builds)
- Android Studio (for Android builds)

### Expo

> **Expo Go is not supported.** These packages use native modules that cannot run in Expo Go.

Use one of:
- **Bare workflow** — run `npx expo prebuild` then `pod install`
- **EAS Build** — run `eas build` for cloud builds

---

## Installation

### Step 1 — Install the core package

```bash
npm install @credebl/ssi-mobile-core
# or
yarn add @credebl/ssi-mobile-core
```

### Step 2 — Install the required native peer dependency

Install the version that belongs to your SDK version, see [compatibility](#compatibility). For SDK 2.3.0 it is 0.6.0.

```bash
npm install @openwallet-foundation/askar-react-native@0.6.1
# or
yarn add @openwallet-foundation/askar-react-native@0.6.1
```

### Step 3 — iOS: install pods

```bash
cd ios && pod install
```

> **Note:** If you see a build error on iOS, make sure your minimum deployment target is 13.0 or higher in your `Podfile`:
> ```ruby
> platform :ios, '13.0'
> ```

### Step 4 — Android: check gradle config

In `android/app/build.gradle`, ensure `minSdkVersion` is at least 24:

```groovy
android {
  defaultConfig {
    minSdkVersion 24
  }
}
```

### Expo bare workflow

After installing packages, run:

```bash
npx expo prebuild
cd ios && pod install  # iOS only
```

---

## Quick Start

### Level 1 — Core only (wallet + DID operations)

Wrap your app root with `MobileSDKProvider`, then initialize the SDK on startup.

```tsx
// App.tsx
import { MobileSDKProvider } from '@credebl/ssi-mobile-core'
import { AppInitializer } from './AppInitializer'

export default function App() {
  return (
    <MobileSDKProvider>
      <AppInitializer />
      {/* rest of your app */}
    </MobileSDKProvider>
  )
}
```

```tsx
// AppInitializer.tsx
import { useEffect } from 'react'
import { useMobileSDKInitializer, ConsoleLogger, LogLevel } from '@credebl/ssi-mobile-core'

export function AppInitializer() {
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

Access the SDK from any component:

```tsx
import { useMobileSDK } from '@credebl/ssi-mobile-core'

function MyComponent() {
  const { sdk, isInitialized } = useMobileSDK()

  if (!isInitialized || !sdk) return null

  const handleCreateDid = async () => {
    const didRecord = await sdk.createDid({ method: 'key' })
    console.log('Created DID:', didRecord)
  }

  return <Button title="Create DID" onPress={handleCreateDid} />
}
```

---

### Level 2 — Add DIDComm (connections, credentials, proofs)

DIDComm lets your wallet connect to issuers, receive credential offers, and respond to proof requests.

**Install additional packages:**

```bash
npm install @credebl/ssi-mobile-didcomm @hyperledger/anoncreds-react-native@0.4.1 @hyperledger/indy-vdr-react-native@0.3.0
# or
yarn add @credebl/ssi-mobile-didcomm @hyperledger/anoncreds-react-native@0.4.1 @hyperledger/indy-vdr-react-native@0.3.0
```

**iOS — install pods:**

```bash
cd ios && pod install
```

**Configure and initialize:**

```tsx
// config.ts
import { MobileSDKOptions, ConsoleLogger, LogLevel } from '@credebl/ssi-mobile-core'
import { DidCommSDK, DidCommMediatorPickupStrategy } from '@credebl/ssi-mobile-didcomm'

type AppModules = { didcomm: DidCommSDK }

export function createConfig(walletId: string, walletKey: string): MobileSDKOptions<AppModules> {
  return {
    agentConfig: {
      label: 'My Wallet',
      logger: new ConsoleLogger(LogLevel.debug),
    },
    askarConfig: {
      id: walletId,
      key: walletKey,
    },
    modules: {
      didcomm: new DidCommSDK({
        peerNumAlgoForDidExchangeRequests: 1,
        peerNumAlgoForDidRotation: 4,
        processDidCommMessagesConcurrently: false,
        mediatorPickupStrategy: DidCommMediatorPickupStrategy.PickUpV2LiveMode,
      }),
    },
  }
}
```

**Add the DIDComm provider:**

```tsx
// App.tsx
import { MobileSDKProvider, MobileSDK, useMobileSDK } from '@credebl/ssi-mobile-core'
import { DidCommSDK } from '@credebl/ssi-mobile-didcomm'

type AppModules = { didcomm: DidCommSDK }

function SDKProviders({ children }: { children: React.ReactNode }) {
  const { sdk } = useMobileSDK<AppModules>()
  if (!sdk?.agent) return null
  return (
    <DidCommSDK.DidCommProvider agent={sdk.agent}>
      {children}
    </DidCommSDK.DidCommProvider>
  )
}

export default function App() {
  return (
    <MobileSDKProvider>
      <MobileSDK.AppProvider>
        <SDKProviders>
          {/* your app */}
        </SDKProviders>
      </MobileSDK.AppProvider>
    </MobileSDKProvider>
  )
}
```

**Use DIDComm features:**

```tsx
import { useMobileSDK } from '@credebl/ssi-mobile-core'
import { DidCommSDK } from '@credebl/ssi-mobile-didcomm'

type AppModules = { didcomm: DidCommSDK }

function ConnectScreen() {
  const { sdk } = useMobileSDK<AppModules>()

  const handleScan = async (invitationUrl: string) => {
    // Accept a connection invitation scanned from a QR code
    const oobRecord = await sdk.modules.didcomm.connections.acceptInvitationFromUrl(
      invitationUrl,
      { label: 'My Wallet' }
    )
    console.log('Connected!', oobRecord)
  }

  return <QRScanner onScan={handleScan} />
}
```

See the [`@credebl/ssi-mobile-didcomm` README](./packages/didcomm/README.md) for the full API reference.

---

### Level 3 — Add OpenID4VC (credential issuance via QR / deep link)

OpenID4VC lets users receive credentials from web-based issuers by scanning a QR code or following a deep link.

```bash
npm install @credebl/ssi-mobile-openid4vc
# or
yarn add @credebl/ssi-mobile-openid4vc
```

See the [`@credebl/ssi-mobile-openid4vc` README](./packages/openid4vc/README.md) for setup and API reference.

> For W3C VCDM 2.0 credentials with Data Integrity proofs, your app must apply the Credo patches of this repository and
> install `rdf-canonize` 5. For `did:web` issuers, it must add the `did:web` resolver. See
> [VCDM 2.0 credentials with Data Integrity proofs](./packages/openid4vc/README.md#vcdm-20-credentials-with-data-integrity-proofs).

---

## Further Reading

- [`@credebl/ssi-mobile-core` — full API reference](./packages/core/README.md)
- [`@credebl/ssi-mobile-didcomm` — full API reference](./packages/didcomm/README.md)
