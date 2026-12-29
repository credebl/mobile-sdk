// A minimal OID4VCI 1.0 issuer and OpenID4VP verifier that issues VCDM 2.0 `ldp_vc` credentials with Data Integrity proofs
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { AskarModule } from '@credo-ts/askar'
import {
  Agent,
  ConsoleLogger,
  CREDENTIALS_CONTEXT_V2_URL,
  JsonTransformer,
  LogLevel,
  TypedArrayEncoder,
  W3cV2Credential,
  W3cV2DataIntegrityVerifiablePresentation,
  W3cV2Presentation,
} from '@credo-ts/core'
import { agentDependencies } from '@credo-ts/node'
import { askar } from '@openwallet-foundation/askar-nodejs'

export const VOCAB = 'https://example.com/vocab#'
export const PERSON_CONTEXT = {
  PersonCredential: `${VOCAB}PersonCredential`,
  fullName: `${VOCAB}fullName`,
  country: `${VOCAB}country`,
}

const decodeSegment = (segment) => JSON.parse(TypedArrayEncoder.toUtf8String(TypedArrayEncoder.fromBase64Url(segment)))

export async function createTestIssuer() {
  const agent = new Agent({
    config: { logger: new ConsoleLogger(LogLevel.off) },
    dependencies: agentDependencies,
    modules: {
      askar: new AskarModule({
        askar,
        store: { id: 'issuer', key: 'issuer', database: { type: 'sqlite', config: { inMemory: true } } },
      }),
    },
  })
  await agent.initialize()

  const { didState } = await agent.dids.create({
    method: 'key',
    options: { createKey: { type: { kty: 'OKP', crv: 'Ed25519' } } },
  })
  const did = didState.did
  const verificationMethod = `${did}#${did.slice('did:key:'.length)}`

  const signCredential = async ({
    subjectId,
    cryptosuite,
    contexts = [PERSON_CONTEXT],
    claims = { fullName: 'Asha Rao', country: 'India' },
  }) => {
    const credential = await agent.w3cV2Credentials.signCredential({
      format: 'di_vc',
      cryptosuite,
      verificationMethod,
      credential: new W3cV2Credential({
        context: [CREDENTIALS_CONTEXT_V2_URL, ...contexts],
        type: ['VerifiableCredential', 'PersonCredential'],
        issuer: did,
        validFrom: '2026-01-01T00:00:00Z',
        validUntil: '2036-01-01T00:00:00Z',
        credentialSubject: { id: subjectId, ...claims },
      }),
    })
    return credential.securedCredential
  }

  // Set per test: what and how to sign, and optionally how to change the signed credential
  const issuance = {
    cryptosuite: undefined,
    contexts: undefined,
    claims: undefined,
    transform: (credential) => credential,
  }
  const presentation = { vpToken: undefined }

  let baseUrl
  const server = createServer(async (request, response) => {
    const json = (body, status = 200) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(body))
    }
    try {
      const { pathname } = new URL(request.url, baseUrl)
      const body = await text(request)
      if (pathname === '/.well-known/openid-credential-issuer') {
        return json({
          credential_issuer: baseUrl,
          credential_endpoint: `${baseUrl}/credential`,
          nonce_endpoint: `${baseUrl}/nonce`,
          display: [{ name: 'Test issuer' }],
          credential_configurations_supported: {
            person: {
              format: 'ldp_vc',
              cryptographic_binding_methods_supported: ['did:key'],
              credential_signing_alg_values_supported: ['DataIntegrityProof'],
              // ES256 comes first, but a VCDM 2.0 ldp_vc can only be presented with an Ed25519 key
              proof_types_supported: { jwt: { proof_signing_alg_values_supported: ['ES256', 'EdDSA'] } },
              credential_definition: {
                '@context': [CREDENTIALS_CONTEXT_V2_URL],
                type: ['VerifiableCredential', 'PersonCredential'],
              },
            },
          },
        })
      }
      if (pathname === '/.well-known/oauth-authorization-server') {
        return json({
          issuer: baseUrl,
          token_endpoint: `${baseUrl}/token`,
          grant_types_supported: ['urn:ietf:params:oauth:grant-type:pre-authorized_code'],
          'pre-authorized_grant_anonymous_access_supported': true,
        })
      }
      if (pathname === '/token') return json({ access_token: 'access-token', token_type: 'Bearer', expires_in: 300 })
      if (pathname === '/nonce') return json({ c_nonce: 'c-nonce' })
      if (pathname === '/credential') {
        const { proof, proofs } = JSON.parse(body)
        const proofJwt = proofs?.jwt[0] ?? proof.jwt
        const holderDid = decodeSegment(proofJwt.split('.')[0]).kid.split('#')[0]
        const { cryptosuite, contexts, claims } = issuance
        const credential = await signCredential({ subjectId: holderDid, cryptosuite, contexts, claims })
        return json({ credentials: [{ credential: issuance.transform(credential) }] })
      }
      if (pathname === '/response') {
        presentation.vpToken = JSON.parse(new URLSearchParams(body).get('vp_token'))
        return json({})
      }
      return json({ error: 'not_found' }, 404)
    } catch (error) {
      return json({ error: 'server_error', error_description: String(error) }, 500)
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${server.address().port}`

  return {
    did,
    get baseUrl() {
      return baseUrl
    },
    issuance,
    signCredential,
    createOffer() {
      const offer = {
        credential_issuer: baseUrl,
        credential_configuration_ids: ['person'],
        grants: { 'urn:ietf:params:oauth:grant-type:pre-authorized_code': { 'pre-authorized_code': 'code' } },
      }
      return `openid-credential-offer://?credential_offer=${encodeURIComponent(JSON.stringify(offer))}`
    },
    createProofRequest({ nonce, claims = [{ path: ['credentialSubject', 'fullName'] }] }) {
      return {
        client_id: `redirect_uri:${baseUrl}/response`,
        response_type: 'vp_token',
        response_mode: 'direct_post',
        response_uri: `${baseUrl}/response`,
        nonce,
        client_metadata: { vp_formats_supported: { ldp_vc: { proof_type_values: ['DataIntegrityProof'] } } },
        dcql_query: {
          credentials: [
            { id: 'person', format: 'ldp_vc', meta: { type_values: [[`${VOCAB}PersonCredential`]] }, claims },
          ],
        },
      }
    },
    takePresentation() {
      const { vpToken } = presentation
      presentation.vpToken = undefined
      return vpToken?.person[0]
    },
    verifyPresentation(vp, { nonce }) {
      return agent.w3cV2Credentials.verifyPresentation({
        presentation: W3cV2DataIntegrityVerifiablePresentation.fromObject(
          vp,
          JsonTransformer.fromJSON(vp, W3cV2Presentation, { validate: false })
        ),
        challenge: nonce,
        domain: `redirect_uri:${baseUrl}/response`,
      })
    },
    async close() {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
      await agent.shutdown()
    },
  }
}
