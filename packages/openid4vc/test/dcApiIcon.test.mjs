import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import test, { after, afterEach, before } from 'node:test'
import { dataPath } from './support/reactNativeEnvironment.mjs'

const { ConsoleLogger, Kms, LogLevel, MdocRecord, SdJwtVcRecord } = await import('@credo-ts/core')
const { registrations } = await import('@animo-id/expo-digital-credentials-api')
const { Asset } = await import('expo-asset')
const { Image } = await import('expo-image')
const { ImageManipulator } = await import('expo-image-manipulator')
const { Platform } = await import('react-native')
const { MobileSDK } = await import('../../core/build/MobileSDK.mjs')
const { OpenID4VCSDK } = await import('../build/OpenIDSdk.mjs')
const { setOpenId4VcCredentialMetadata } = await import('../build/metadata/metadata.mjs')

const BACKGROUND = 'https://issuer.example.com/background.png'
const LOGO = 'https://issuer.example.com/logo.png'
const BUNDLED_ICON = 7 // what Metro returns for require('./icon.png')
const DATA_URL = 'data:image/png;base64,AAAA'

// The image modules give an icon that names its source
const iconOf = (source) => `data:image/png;base64,${source}`
const unavailable = new Set()
const loaded = []
const createAsset = (source) => {
  const asset = {
    localUri: undefined,
    downloadAsync: async () => {
      loaded.push(source)
      if (unavailable.has(source)) throw new Error('Network request failed')
      asset.localUri = String(source)
      return asset
    },
  }
  return asset
}
Asset.fromURI = createAsset
Asset.fromModule = createAsset
Image.loadAsync = async (uri) => ({ uri, width: 256, height: 128 })
ImageManipulator.manipulate = ({ uri }) => ({
  resize: () => ({ renderAsync: async () => ({ saveAsync: async () => ({ base64: uri }) }) }),
})

let sdk
let openId
let issuerCertificate
const configuration = {}

const createKey = async () => {
  const { publicJwk } = await sdk.agent.kms.createKey({ type: { kty: 'EC', crv: 'P-256' } })
  return Kms.PublicJwk.fromPublicJwk(publicJwk)
}

before(async () => {
  Platform.OS = 'android'
  openId = new OpenID4VCSDK(configuration)
  ;({ sdk } = await MobileSDK.initializeSDK({
    agentConfig: { logger: new ConsoleLogger(LogLevel.off) },
    askarConfig: { id: 'icons', key: 'icons' },
    modules: { openId },
  }))
  issuerCertificate = await sdk.agent.x509.createCertificate({
    authorityKey: await createKey(),
    issuer: { commonName: 'Test issuer', countryName: 'IN' },
    validity: { notBefore: new Date('2026-01-01'), notAfter: new Date('2036-01-01') },
    extensions: { subjectAlternativeName: { name: [{ type: 'url', value: 'https://issuer.example.com' }] } },
  })
})

afterEach(async () => {
  Platform.OS = 'android'
  configuration.dcApiFallbackIcon = undefined
  unavailable.clear()
  loaded.length = 0
  registrations.length = 0
  for (const { id } of await sdk.agent.mdoc.getAll()) await sdk.agent.mdoc.deleteById(id)
  for (const { id } of await sdk.agent.sdJwtVc.getAll()) await sdk.agent.sdJwtVc.deleteById(id)
})

after(async () => {
  await sdk?.agent.shutdown()
  rmSync(dataPath, { recursive: true, force: true })
})

const createRecord = {
  mdoc: async () =>
    MdocRecord.fromMdoc(
      await sdk.agent.mdoc.sign({
        docType: 'org.iso.18013.5.1.mDL',
        validityInfo: { validUntil: new Date('2036-01-01') },
        namespaces: { 'org.iso.18013.5.1': { family_name: 'Rao' } },
        issuerCertificate,
        holderKey: await createKey(),
      })
    ),
  'SD-JWT VC': async () => {
    const sdJwtVc = await sdk.agent.sdJwtVc.sign({
      payload: { vct: 'https://issuer.example.com/identity', family_name: 'Rao' },
      issuer: { method: 'x5c', x5c: [issuerCertificate], issuer: 'https://issuer.example.com' },
      holder: { method: 'jwk', jwk: await createKey() },
    })
    return new SdJwtVcRecord({ credentialInstances: [{ compactSdJwtVc: sdJwtVc.compact }] })
  },
}

/** Stores a credential the way a wallet does, and returns the icons it registers with Android. */
async function storeAndGetIcons(format, { background, logo } = {}) {
  const record = await createRecord[format]()
  setOpenId4VcCredentialMetadata(record, {
    credential: { display: [{ name: 'Test', ...(background && { background_image: { uri: background } }) }] },
    issuer: {
      id: 'https://issuer.example.com',
      display: [{ name: 'Test issuer', ...(logo && { logo: { uri: logo } }) }],
    },
  })
  const count = registrations.length
  await openId.storeOpenIdCredential(record)
  // storeOpenIdCredential does not wait for the registration
  for (let i = 0; i < 200 && registrations.length === count; i++)
    await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(registrations.length, count + 1)
  return registrations.at(-1).credentials.map(({ display }) => display.iconDataUrl)
}

for (const format of Object.keys(createRecord)) {
  test(`${format}: uses the fallback icon when the issuer gives no images`, async () => {
    configuration.dcApiFallbackIcon = BUNDLED_ICON
    assert.deepEqual(await storeAndGetIcons(format), [iconOf(BUNDLED_ICON)])
  })

  test(`${format}: prefers the background image, then the logo`, async () => {
    configuration.dcApiFallbackIcon = BUNDLED_ICON
    assert.deepEqual(await storeAndGetIcons(format, { background: BACKGROUND, logo: LOGO }), [iconOf(BACKGROUND)])
    assert.deepEqual(loaded, [BACKGROUND])
  })

  test(`${format}: tries the next image when one cannot be loaded`, async () => {
    configuration.dcApiFallbackIcon = BUNDLED_ICON
    unavailable.add(BACKGROUND)
    assert.deepEqual(await storeAndGetIcons(format, { background: BACKGROUND, logo: LOGO }), [iconOf(LOGO)])

    unavailable.add(LOGO)
    await openId.registerCredentialsForDcApi()
    assert.equal(registrations.at(-1).credentials[0].display.iconDataUrl, iconOf(BUNDLED_ICON))
  })

  test(`${format}: has no icon without images and fallback icon`, async () => {
    assert.deepEqual(await storeAndGetIcons(format), [undefined])
    assert.deepEqual(loaded, [])
  })
}

test('the fallback icon can be a URL or a data URL', async () => {
  for (const [source, icon] of [
    ['https://wallet.example.com/icon.png', iconOf('https://wallet.example.com/icon.png')],
    [DATA_URL, DATA_URL],
  ]) {
    configuration.dcApiFallbackIcon = source
    assert.equal((await storeAndGetIcons('mdoc'))[0], icon)
  }
})

test('the fallback icon is loaded once for all credentials', async () => {
  await storeAndGetIcons('mdoc')
  await storeAndGetIcons('SD-JWT VC')
  configuration.dcApiFallbackIcon = BUNDLED_ICON
  await openId.registerCredentialsForDcApi()

  assert.deepEqual(
    registrations.at(-1).credentials.map(({ display }) => display.iconDataUrl),
    [iconOf(BUNDLED_ICON), iconOf(BUNDLED_ICON)]
  )
  assert.deepEqual(loaded, [BUNDLED_ICON])
})

test('credentials are registered without an icon when the fallback icon cannot be loaded', async () => {
  configuration.dcApiFallbackIcon = BUNDLED_ICON
  unavailable.add(BUNDLED_ICON)
  assert.deepEqual(await storeAndGetIcons('mdoc'), [undefined])
})

test('nothing is loaded or registered on iOS', async () => {
  configuration.dcApiFallbackIcon = BUNDLED_ICON
  Platform.OS = 'ios'
  await openId.registerCredentialsForDcApi()
  assert.deepEqual([loaded, registrations], [[], []])
})
