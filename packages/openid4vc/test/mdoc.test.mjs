import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import test, { after, before } from 'node:test'
import { dataPath } from './support/reactNativeEnvironment.mjs'

const { AskarModule } = await import('@credo-ts/askar')
const { Agent, ConsoleLogger, DcqlService, DifPresentationExchangeService, Kms, LogLevel, MdocRecord } = await import(
  '@credo-ts/core'
)
const { agentDependencies } = await import('@credo-ts/node')
const { askar } = await import('@openwallet-foundation/askar-nodejs')
const { getCredentialBindingResolver } = await import('../build/credentialBindingResolver.mjs')
const { getDisclosedAttributeNamesForDisplay } = await import('../build/display/display.mjs')
const { formatDcqlCredentialsForRequest, formatDifPexCredentialsForRequest } = await import(
  '../build/resolverProof.mjs'
)

const DOC_TYPE = 'org.iso.18013.5.1.mDL'
const NAMESPACE = 'org.iso.18013.5.1'

let agent

before(async () => {
  agent = new Agent({
    config: { logger: new ConsoleLogger(LogLevel.off) },
    dependencies: agentDependencies,
    modules: {
      askar: new AskarModule({
        askar,
        store: { id: 'mdoc', key: 'mdoc', database: { type: 'sqlite', config: { inMemory: true } } },
      }),
    },
  })
  await agent.initialize()

  const createKey = async () => {
    const { publicJwk } = await agent.kms.createKey({ type: { kty: 'EC', crv: 'P-256' } })
    return Kms.PublicJwk.fromPublicJwk(publicJwk)
  }
  const issuerCertificate = await agent.x509.createCertificate({
    authorityKey: await createKey(),
    issuer: { commonName: 'Test issuer', countryName: 'IN' },
    validity: { notBefore: new Date('2026-01-01'), notAfter: new Date('2036-01-01') },
  })
  const mdoc = await agent.mdoc.sign({
    docType: DOC_TYPE,
    validityInfo: { validUntil: new Date('2036-01-01') },
    namespaces: {
      [NAMESPACE]: {
        family_name: 'Rao',
        given_name: 'Asha',
        document_number: 'DL-123',
        age_over_18: true,
        age_over_65: false,
        birth_date: new Date('1996-04-12'),
      },
    },
    issuerCertificate,
    holderKey: await createKey(),
  })
  await agent.mdoc.store({ record: MdocRecord.fromMdoc(mdoc) })
})

after(async () => {
  await agent.shutdown()
  rmSync(dataPath, { recursive: true, force: true })
})

const formatRequestFor = async (...elements) => {
  const definition = {
    id: 'request',
    input_descriptors: [
      {
        id: DOC_TYPE,
        format: { mso_mdoc: { alg: ['ES256'] } },
        constraints: {
          limit_disclosure: 'required',
          fields: elements.map((element) => ({ path: [`$['${NAMESPACE}']['${element}']`], intent_to_retain: false })),
        },
      },
    ],
  }
  const credentials = await agent.dependencyManager
    .resolve(DifPresentationExchangeService)
    .getCredentialsForRequest(agent.context, definition)
  return formatDifPexCredentialsForRequest(credentials, definition).entries[0].credentials[0]
}

test('a presentation exchange request shows only the requested mdoc attributes as disclosed', async () => {
  const { credential, disclosed } = await formatRequestFor('family_name', 'age_over_18')

  assert.deepEqual(disclosed.attributes, { family_name: 'Rao', age_over_18: true })
  assert.deepEqual(disclosed.paths, [
    [NAMESPACE, 'family_name'],
    [NAMESPACE, 'age_over_18'],
  ])
  assert.equal(disclosed.metadata.type, DOC_TYPE)
  // The credential itself still has all attributes
  assert.equal(Object.keys(credential.attributes).length, 6)
})

const formatDcqlRequestFor = async (...elements) => {
  const query = {
    credentials: [
      {
        id: 'mdl',
        format: 'mso_mdoc',
        meta: { doctype_value: DOC_TYPE },
        claims: elements.map((element) => ({ path: [NAMESPACE, element] })),
      },
    ],
  }
  const result = await agent.dependencyManager.resolve(DcqlService).getCredentialsForRequest(agent.context, query)
  return formatDcqlCredentialsForRequest(result).entries[0].credentials[0]
}

for (const [name, formatRequest] of [
  ['presentation exchange', formatRequestFor],
  ['DCQL', formatDcqlRequestFor],
]) {
  test(`a ${name} request lists disclosed mdoc attributes that are false or a date`, async () => {
    const disclosedCredential = await formatRequest('age_over_65', 'birth_date')

    assert.deepEqual(Object.keys(disclosedCredential.disclosed.attributes).sort(), ['age_over_65', 'birth_date'])
    assert.equal(disclosedCredential.disclosed.attributes.age_over_65, false)
    assert.deepEqual(disclosedCredential.disclosed.paths.map(([, element]) => element).sort(), [
      'age_over_65',
      'birth_date',
    ])
    assert.equal(getDisclosedAttributeNamesForDisplay(disclosedCredential).length, 2)
  })
}

const bindMdoc = (bindingMethods) => {
  const didMethods = bindingMethods?.filter((method) => method.startsWith('did:'))
  return getCredentialBindingResolver({})({
    agentContext: agent.context,
    credentialFormat: 'mso_mdoc',
    credentialConfigurationId: 'mdl',
    credentialConfiguration: { format: 'mso_mdoc', doctype: DOC_TYPE },
    issuerMaxBatchSize: 1,
    proofTypes: { jwt: { supportedSignatureAlgorithms: ['ES256'], keyAttestationsRequired: false } },
    // The same values as Credo passes
    supportedDidMethods: didMethods,
    supportsAllDidMethods: bindingMethods?.includes('did') ?? false,
    supportsJwk: bindingMethods?.some((method) => method === 'jwk' || method === 'cose_key') ?? false,
    metadata: {},
    cNonce: 'c-nonce',
  })
}

for (const [name, bindingMethods] of [
  ['did:key next to key binding', ['cose_key', 'jwk', 'did:key']],
  ['did:jwk next to key binding', ['cose_key', 'did:jwk']],
  ['all did methods next to key binding', ['jwk', 'did']],
  ['only key binding', ['cose_key']],
  ['no binding methods', undefined],
]) {
  test(`an mdoc is bound to a key when the issuer lists ${name}`, async () => {
    const binding = await bindMdoc(bindingMethods)

    assert.equal(binding.method, 'jwk')
    assert.equal(binding.keys.length, 1)
  })
}

test('an mdoc cannot be bound when the issuer accepts only DIDs', async () => {
  await assert.rejects(bindMdoc(['did:key']), /No supported binding method could be found/)
})
