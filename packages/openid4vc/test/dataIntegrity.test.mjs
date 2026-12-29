import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import test, { after, afterEach, before } from 'node:test'
import { dataPath } from './support/reactNativeEnvironment.mjs'

const { ClaimFormat, ConsoleLogger, LogLevel, W3cV2CredentialRecord } = await import('@credo-ts/core')
const { CredentialRecord, MobileSDK } = await import('../../core/build/MobileSDK.mjs')
const { OpenID4VCSDK } = await import('../build/OpenIDSdk.mjs')
const { getCredentialForDisplay } = await import('../build/display/display.mjs')
const { assertW3cCredentialsBoundToHolderDid, HolderBindingMismatchError } = await import(
  '../build/credentialBindingResolver.mjs'
)
const { createTestIssuer, PERSON_CONTEXT, VOCAB } = await import('./support/testIssuer.mjs')

const CRYPTOSUITES = ['eddsa-jcs-2022', 'eddsa-rdfc-2022']

let issuer
let sdk
let openId

before(async () => {
  issuer = await createTestIssuer()
  openId = new OpenID4VCSDK({})
  ;({ sdk } = await MobileSDK.initializeSDK({
    agentConfig: { logger: new ConsoleLogger(LogLevel.off), allowInsecureHttpUrls: true },
    askarConfig: { id: 'holder', key: 'holder' },
    modules: { openId },
  }))
})

afterEach(async () => {
  for (const id of await listIds()) await sdk.deleteCredential({ id, format: CredentialRecord.W3c })
})

after(async () => {
  await sdk?.agent.shutdown()
  await issuer?.close()
  rmSync(dataPath, { recursive: true, force: true })
})

async function receiveCredential(cryptosuite, transform = (credential) => credential, { contexts, claims } = {}) {
  Object.assign(issuer.issuance, { cryptosuite, transform, contexts, claims })
  const { resolvedCredentialOffer } = await openId.resolveOpenId4VciOffer({ offer: { uri: issuer.createOffer() } })
  const accessToken = await openId.acquirePreAuthorizedAccessToken({ resolvedCredentialOffer })
  const { credentials } = await openId.receiveCredentialFromOpenId4VciOffer({ resolvedCredentialOffer, accessToken })
  assert.equal(credentials.length, 1)
  return credentials[0].credential
}

const listIds = async (query) =>
  (await sdk.getCredentials({ format: CredentialRecord.W3c, ...query })).map((record) => record.id)

test('runs without crypto.subtle, like React Native', () => {
  assert.equal(globalThis.crypto.subtle, undefined)
})

for (const cryptosuite of CRYPTOSUITES) {
  test(`${cryptosuite}: receives, stores, lists, presents and deletes a VCDM 2.0 ldp_vc`, async () => {
    const record = await receiveCredential(cryptosuite)
    assert.ok(record instanceof W3cV2CredentialRecord)
    assert.equal(record.firstCredential.claimFormat, ClaimFormat.DiVc)
    assert.equal(record.firstCredential.securedCredential.proof.cryptosuite, cryptosuite)

    await openId.storeOpenIdCredential(record)
    assert.deepEqual(await listIds(), [record.id])
    assert.deepEqual(await listIds({ format: undefined }), [record.id])
    const page = await sdk.getCredentials({ query: { types: ['PersonCredential'], page: 1 } })
    assert.deepEqual(
      page.data.map(({ id }) => id),
      [record.id]
    )

    await sdk.setTagsToCredential({ credId: record.id, tags: { reference: cryptosuite } })
    const [tagged] = await sdk.getCredentialsByTag({ tags: { reference: cryptosuite } })
    assert.equal(tagged.id, record.id)

    const display = getCredentialForDisplay(tagged)
    assert.equal(display.id, `w3c-credential-${record.id}`)
    assert.equal(display.claimFormat, ClaimFormat.DiVc)
    assert.equal(display.display.name, 'Person credential')
    assert.equal(display.display.issuer.name, 'Test issuer')
    assert.equal(display.attributes.fullName, 'Asha Rao')
    assert.equal(display.metadata.issuer, issuer.did)
    assert.equal(display.metadata.validFrom, '2026-01-01T00:00:00.000Z')

    const resolvedRequest = await openId.getCredentialsForProofRequest({
      requestPayload: issuer.createProofRequest({ nonce: 'nonce' }),
    })
    const { formattedSubmission } = resolvedRequest
    assert.equal(formattedSubmission.areAllSatisfied, true)
    assert.equal(formattedSubmission.entries[0].credentials[0].credential.record.id, record.id)

    // With the user's selection, and with the default one
    for (const selectedCredentials of [{ person: record.id }, {}]) {
      await openId.shareProof({ resolvedRequest, selectedCredentials })
      const vp = issuer.takePresentation()
      assert.equal(vp.proof.cryptosuite, 'eddsa-jcs-2022')
      assert.equal([vp.verifiableCredential].flat()[0].proof.cryptosuite, cryptosuite)
      const result = await issuer.verifyPresentation(vp, { nonce: 'nonce' })
      assert.equal(result.isValid, true, result.error?.message)
      assert.equal((await issuer.verifyPresentation(vp, { nonce: 'other' })).isValid, false)
    }

    await sdk.deleteCredential({ id: record.id, format: CredentialRecord.W3c })
    assert.deepEqual(await listIds(), [])
  })

  test(`${cryptosuite}: rejects a tampered credential`, async () => {
    await assert.rejects(
      receiveCredential(cryptosuite, (credential) => ({
        ...credential,
        credentialSubject: { ...credential.credentialSubject, country: 'France' },
      })),
      /Failed to validate credential/
    )
    assert.deepEqual(await listIds(), [])
  })
}

// The keys of an index map (`@container: @index`) are not converted to RDF, so an eddsa-rdfc-2022 proof does not cover them
const MEMBER_CONTEXT = {
  '@version': 1.1,
  fullName: `${VOCAB}fullName`,
  role: `${VOCAB}role`,
  PersonCredential: `${VOCAB}PersonCredential`,
  member: { '@id': `${VOCAB}member`, '@container': '@index' },
}
// With a property-based index the keys are values of that property, which are converted to RDF
const ROLE_CONTEXT = { ...MEMBER_CONTEXT, member: { ...MEMBER_CONTEXT.member, '@index': `${VOCAB}role` } }
const MEMBER = { id: 'https://example.com/members/1', fullName: 'Asha Rao' }

const changeSubject = (change) => (credential) => ({
  ...credential,
  credentialSubject: { ...credential.credentialSubject, ...change },
})

for (const [name, change] of [
  ['an array changed to an index map', { member: { admin: MEMBER } }],
  ['an added @index', { member: [{ ...MEMBER, '@index': 'admin' }] }],
]) {
  for (const cryptosuite of CRYPTOSUITES) {
    test(`${cryptosuite}: rejects a credential with ${name}`, async () => {
      const issuance = { contexts: [MEMBER_CONTEXT], claims: { member: [MEMBER] } }
      // Only the change makes it invalid
      await receiveCredential(cryptosuite, undefined, issuance)
      await assert.rejects(
        receiveCredential(cryptosuite, changeSubject(change), issuance),
        /Failed to validate credential/
      )
    })
  }
}

test('eddsa-rdfc-2022: refuses to sign an index map', async () => {
  await assert.rejects(
    issuer.signCredential({
      subjectId: issuer.did,
      cryptosuite: 'eddsa-rdfc-2022',
      contexts: [MEMBER_CONTEXT],
      claims: { member: { admin: MEMBER } },
    }),
    /@index 'admin' is not converted to RDF/
  )
})

test('eddsa-rdfc-2022: accepts a property-based index, and rejects a changed key', async () => {
  const issuance = { contexts: [ROLE_CONTEXT], claims: { member: { admin: MEMBER } } }
  const record = await receiveCredential('eddsa-rdfc-2022', undefined, issuance)
  assert.deepEqual(record.firstCredential.securedCredential.credentialSubject.member, { admin: MEMBER })

  await assert.rejects(
    receiveCredential('eddsa-rdfc-2022', changeSubject({ member: { guest: MEMBER } }), issuance),
    /Failed to validate credential/
  )
})

test('MobileSDK.storeOpenIdCredential stores a VCDM 2.0 record', async () => {
  const record = await receiveCredential('eddsa-rdfc-2022')
  await sdk.storeOpenIdCredential(record)
  assert.deepEqual(await listIds(), [record.id])
})

test('a stored credential whose context cannot be loaded does not prevent presenting another one', async () => {
  const record = await receiveCredential('eddsa-jcs-2022')
  await sdk.storeOpenIdCredential(record)
  const subjectId = record.firstCredential.resolvedCredential.credentialSubjectIds[0]
  const unreachable = await issuer.signCredential({
    subjectId,
    cryptosuite: 'eddsa-jcs-2022',
    contexts: [PERSON_CONTEXT, `${issuer.baseUrl}/missing-context`],
  })
  const other = new W3cV2CredentialRecord({ credentialInstances: [{ credential: JSON.stringify(unreachable) }] })
  await sdk.storeOpenIdCredential(other)
  assert.equal((await listIds()).length, 2)

  const { formattedSubmission } = await openId.getCredentialsForProofRequest({
    requestPayload: issuer.createProofRequest({ nonce: 'nonce' }),
  })
  assert.deepEqual(
    formattedSubmission.entries[0].credentials.map(({ credential }) => credential.record.id),
    [record.id]
  )
})

test('assertW3cCredentialsBoundToHolderDid checks the subject of VCDM 2.0 credentials', async () => {
  const record = await receiveCredential('eddsa-jcs-2022')
  const [holderDid] = record.firstCredential.resolvedCredential.credentialSubjectIds
  assertW3cCredentialsBoundToHolderDid([record], holderDid)
  assert.throws(
    () => assertW3cCredentialsBoundToHolderDid([record], 'did:web:other.example'),
    HolderBindingMismatchError
  )
})

test('getCredentialForDisplay picks the language of VCDM 2.0 names and descriptions', async () => {
  const securedCredential = {
    ...(await issuer.signCredential({ subjectId: 'did:example:holder', cryptosuite: 'eddsa-jcs-2022' })),
    name: [
      { '@value': 'Personne', '@language': 'fr' },
      { '@value': 'Person', '@language': 'en' },
    ],
    description: { '@value': 'A person', '@language': 'en' },
    issuer: { id: issuer.did, name: { '@value': 'Issuer', '@language': 'en' } },
  }
  const record = new W3cV2CredentialRecord({ credentialInstances: [{ credential: JSON.stringify(securedCredential) }] })
  assert.equal(getCredentialForDisplay(record).display.name, 'Person')
  assert.equal(getCredentialForDisplay(record, 'fr').display.name, 'Personne')
  assert.equal(getCredentialForDisplay(record).display.description, 'A person')
  assert.equal(getCredentialForDisplay(record).display.issuer.name, 'Issuer')
})
