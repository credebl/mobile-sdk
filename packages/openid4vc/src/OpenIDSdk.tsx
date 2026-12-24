import {
  DigitalCredentialsApiMatcher,
  DigitalCredentialsRequest,
  registerCredentials,
  sendResponse,
} from '@animo-id/expo-digital-credentials-api'
import type { MobileSDKModule } from '@credebl/ssi-mobile-core'
import {
  type Agent,
  type DifPresentationExchangeDefinitionV2,
  Kms,
  MdocRecord,
  MdocRepository,
  type SdJwtVcPayload,
  SdJwtVcRecord,
  SdJwtVcRepository,
  type SdJwtVcSignOptions,
  W3cCredentialRecord,
  W3cCredentialRepository,
  W3cV2CredentialRecord,
  W3cV2CredentialRepository,
  X509Module,
  type X509ModuleConfigOptions,
} from '@credo-ts/core'
import {
  getOfferedCredentials,
  type OpenId4VciCredentialConfigurationSupportedWithFormats,
  OpenId4VciCredentialResponse,
  OpenId4VciMetadata,
  type OpenId4VciRequestTokenResponse,
  type OpenId4VciResolvedAuthorizationRequest,
  type OpenId4VciResolvedCredentialOffer,
  OpenId4VcModule,
  preAuthorizedCodeGrantIdentifier,
} from '@credo-ts/openid4vc'
import { DeviceRequest, type DocRequest, type IssuerSigned, type IssuerSignedItem } from '@owf/mdoc'
import type { PropsWithChildren, ReactElement } from 'react'
import { Platform } from 'react-native'
import { getScopesForCredentialConfigurationIds } from './authorization'
import {
  assertOfferAcceptsHolderDid,
  assertW3cCredentialsBoundToHolderDid,
  type CredentialBindingPolicy,
  getCredentialBindingResolver,
} from './credentialBindingResolver'
import {
  CredentialItem,
  loadCachedImageAsBase64DataUrl,
  mapMdocAttributes,
  mapMdocAttributesToClaimDisplay,
  mapSdJwtAttributesToClaimDisplay,
} from './dcapi/mapAttributes'
import { type DecodedMdocCredential, decodeMdocCredential, decodeSdJwt } from './decode'
import {
  type CredentialDisplay,
  type FormattedSubmission,
  type FormattedSubmissionEntry,
  type FormattedSubmissionEntrySatisfiedCredential,
  getAttributesAndMetadataForMdocPayload,
  getCredentialForDisplay,
  getSelectedCredentialsForRequest,
} from './display'
import { readableHolderError, withReadableErrors } from './holderErrors'
import { extractOpenId4VcCredentialMetadata, setOpenId4VcCredentialMetadata } from './metadata'
import {
  type CredentialNotificationEvent,
  type CredentialNotificationResult,
  createNotificationContexts,
  DEFAULT_NOTIFICATION_TIMEOUT_MS,
  type OpenId4VciNotificationContext,
  type StoreAndNotifyResult,
  sendCredentialNotifications,
  storeCredentialsAndNotify,
} from './notifications'
import { MdocRecordProvider, SdJwtVcRecordProvider } from './providers'
import {
  formatDcqlCredentialsForRequest,
  formatDifPexCredentialsForRequest,
  type GetCredentialsForProofRequestOptions,
} from './resolverProof'
import { type StatusCheckCredential, verifyCredentialStatus, verifyCredentialStatuses } from './status'
import {
  applySelectedCredentialFilter,
  ensureSingleCredentialRequest,
  extractProviderRequest,
  getHostNameFromUrl,
} from './utils'
import { BiometricAuthenticationError } from './utils/error'

export { extractCredentialPlaceholderFromQueryCredential } from '../src/resolverProof'

export type CredentialsForProofRequest = Awaited<ReturnType<OpenID4VCSDK['getCredentialsForProofRequest']>>

export type OpenId4VcConfiguration = {
  /**
   * How long to wait for the issuer to answer one OID4VCI notification before giving up on it.
   * After a timeout, no further notifications are sent for that batch.
   * @default 5000
   */
  notificationTimeoutMs?: number

  /**
   * Icon of a credential in the credential chooser of Android (Digital Credentials API), for when the background image
   * of the credential and the logo of its issuer are missing or cannot be loaded, for example the icon of the wallet.
   * A bundled image (`require('./icon.png')`), a URL or a data URL. Only the `ubique` matcher shows icons.
   */
  dcApiFallbackIcon?: number | string
} & X509ModuleConfigOptions

type OpenIdCredentialRecord = W3cCredentialRecord | W3cV2CredentialRecord | SdJwtVcRecord | MdocRecord

/**
 * A credential to notify the issuer about: one of the `credentials` returned by
 * `receiveCredentialFromOpenId4VciOffer`, or anything carrying its `notification` context.
 */
export type NotifiableCredential = { notification?: OpenId4VciNotificationContext }

export const getOpenid4VcModules = (configuration: OpenId4VcConfiguration) =>
  ({
    openid4vc: new OpenId4VcModule({}),
    x509: new X509Module({
      trustedCertificates: configuration?.trustedCertificates,
      getTrustedCertificatesForVerification: configuration?.getTrustedCertificatesForVerification,
    }),
  }) as const

export type OpenId4VcAgent = Agent<ReturnType<typeof getOpenid4VcModules>>

/**
 * Returns the issuer-signed items of a credential that answer a doc request. Throws when the
 * credential cannot disclose a requested namespace or element, so it is not offered as a match.
 */
function limitDisclosureToDeviceRequestNameSpaces(issuerSigned: IssuerSigned, docRequest: DocRequest) {
  const issuerNamespaces = issuerSigned.issuerNamespaces?.issuerNamespaces
  const disclosedNamespaces = new Map<string, IssuerSignedItem[]>()

  for (const [namespace, requestedElements] of docRequest.itemsRequest.namespaces) {
    const namespaceItems = issuerNamespaces?.get(namespace)
    if (!namespaceItems) {
      throw new Error(`Credential does not contain the requested namespace '${namespace}'`)
    }

    const disclosedItems: IssuerSignedItem[] = []
    for (const elementIdentifier of requestedElements.keys()) {
      const item = namespaceItems.find((issuerSignedItem) => issuerSignedItem.elementIdentifier === elementIdentifier)
      if (!item) {
        throw new Error(
          `Credential does not contain the requested element '${elementIdentifier}' in namespace '${namespace}'`
        )
      }
      disclosedItems.push(item)
    }

    disclosedNamespaces.set(namespace, disclosedItems)
  }

  return disclosedNamespaces
}

export class OpenID4VCSDK implements MobileSDKModule {
  private agent?: OpenId4VcAgent
  private configuration: OpenId4VcConfiguration

  public constructor(configuration: OpenId4VcConfiguration) {
    this.configuration = configuration
  }

  private assertAndGetAgent(): OpenId4VcAgent {
    if (!this.agent) {
      throw new Error('Agent not initialized')
    }

    return this.agent
  }

  public initialize(agent: OpenId4VcAgent): void {
    this.agent = agent
  }

  public getAgentModules() {
    return getOpenid4VcModules(this.configuration)
  }

  public static OpenIDProvider({ agent, children }: PropsWithChildren<{ agent: Agent }>): ReactElement {
    return (
      <SdJwtVcRecordProvider agent={agent}>
        <MdocRecordProvider agent={agent}>{children}</MdocRecordProvider>
      </SdJwtVcRecordProvider>
    )
  }

  /**
   * Decode a compact SD-JWT VC without storing or verifying it. Use the SDK's proof and display helpers on the
   * decoded credential, or store it with `storeOpenIdCredential`.
   */
  public decodeSdJwt({ jwt }: { jwt: string }) {
    return decodeSdJwt(this.assertAndGetAgent(), jwt)
  }

  /**
   * Decode a base64url-encoded ISO mdoc without storing or verifying it. Returns the namespaces, doc type,
   * validity dates and issuer certificate chain.
   */
  public decodeMdocCredential({ base64Url }: { base64Url: string }): DecodedMdocCredential {
    return decodeMdocCredential(base64Url)
  }

  /**
   * Read the revocation/suspension status of a stored SD-JWT VC or a compact SD-JWT VC.
   *
   * The status list is fetched with the agent's configured fetch. The result is fail-closed: a fetch or parse problem
   * returns `verified: false` with the reason in `error`.
   */
  public async verifyCredentialStatus({ credential }: { credential: StatusCheckCredential }) {
    return verifyCredentialStatus(this.assertAndGetAgent(), { credential })
  }

  /** Read the status of several SD-JWT VCs sequentially, returning one result per credential in input order. */
  public async verifyCredentialStatuses({ credentials }: { credentials: StatusCheckCredential[] }) {
    return verifyCredentialStatuses(this.assertAndGetAgent(), { credentials })
  }

  public async resolveOpenId4VciOffer({
    offer,
    authorization,
    customHeaders,
    fetchAuthorization = true,
    credentialConfigurationIdsToRequest,
  }: {
    offer: { uri: string }
    authorization?: { clientId: string; redirectUri: string }
    customHeaders?: Record<string, unknown>
    fetchAuthorization?: boolean
    credentialConfigurationIdsToRequest?: string[]
  }) {
    const agent = this.assertAndGetAgent()

    agent.config.logger.info(`Receiving openid uri ${offer.uri}`, {
      uri: offer.uri,
    })

    const resolvedCredentialOffer = await withReadableErrors(() =>
      agent.modules.openid4vc.holder.resolveCredentialOffer(offer.uri)
    )
    let resolvedAuthorizationRequest: OpenId4VciResolvedAuthorizationRequest | undefined

    // NOTE: we always assume scopes are used at the moment
    if (fetchAuthorization && resolvedCredentialOffer.credentialOfferPayload.grants?.authorization_code) {
      // If only authorization_code grant is valid and user didn't provide authorization details we can't continue
      if (!resolvedCredentialOffer.credentialOfferPayload.grants[preAuthorizedCodeGrantIdentifier] && !authorization) {
        throw new Error(
          "Missing 'authorization' parameter with 'clientId' and 'redirectUri' and authorization code flow is only allowed grant type on offer."
        )
      }

      if (authorization) {
        resolvedAuthorizationRequest = await withReadableErrors(async () =>
          agent.modules.openid4vc.holder.resolveOpenId4VciAuthorizationRequest(resolvedCredentialOffer, {
            redirectUri: authorization.redirectUri,
            clientId: authorization.clientId,
            scope: getScopesForCredentialConfigurationIds(resolvedCredentialOffer, credentialConfigurationIdsToRequest),
            // Added in patch but not in types
            // @ts-expect-error
            customHeaders,
          })
        )
      }
    }

    return {
      resolvedCredentialOffer,
      resolvedAuthorizationRequest,
    }
  }

  public async acquirePreAuthorizedAccessToken({
    resolvedCredentialOffer,
    txCode,
  }: {
    resolvedCredentialOffer: OpenId4VciResolvedCredentialOffer
    txCode?: string
  }) {
    const agent = this.assertAndGetAgent()
    return await withReadableErrors(() =>
      agent.modules.openid4vc.holder.requestToken({
        resolvedCredentialOffer,
        txCode,
      })
    )
  }

  async parseCredentialResponses(
    credentials: OpenId4VciCredentialResponse[],
    issuerMetadata: OpenId4VciMetadata,
    notificationContexts: OpenId4VciNotificationContext[] = []
  ) {
    return credentials.map(({ record, ...credentialResponse }, index) => {
      // OpenID4VC metadata
      const openId4VcMetadata = extractOpenId4VcCredentialMetadata(credentialResponse.credentialConfiguration, {
        id: issuerMetadata.credentialIssuer.credential_issuer,
        display: issuerMetadata.credentialIssuer.display,
      })
      setOpenId4VcCredentialMetadata(record, openId4VcMetadata)

      return {
        ...credentialResponse,
        credential: record,
        /**
         * Pass this credential to `sendCredentialNotification` after storing it. Holds the access token
         * of the issuance: keep it in memory only.
         */
        notification: notificationContexts[index] as OpenId4VciNotificationContext | undefined,
      }
    })
  }

  public async receiveCredentialFromOpenId4VciOffer({
    resolvedCredentialOffer,
    credentialConfigurationIdsToRequest,
    accessToken,
    clientId,
    pidSchemes,
    requestBatch,
    holderDidUrl,
    bindingPolicy,
    sendNotification = true,
  }: {
    resolvedCredentialOffer: OpenId4VciResolvedCredentialOffer
    credentialConfigurationIdsToRequest?: string[]
    clientId?: string
    pidSchemes?: { sdJwtVcVcts: Array<string>; msoMdocDoctypes: Array<string> }
    requestBatch?: boolean | number
    /**
     * Bind the credentials to this DID instead of a new key: a verification method id
     * (e.g. `did:web:example.com#key-1`), or a bare DID to use its first authentication key.
     * The DID must have been created or imported in this agent.
     */
    holderDidUrl?: string
    /**
     * What to do when the issuer does not support `holderDidUrl` (DID method or key algorithm):
     * `require` fails the request, `prefer` binds to a new key instead. Ignored without `holderDidUrl`.
     * @default "require"
     */
    bindingPolicy?: CredentialBindingPolicy
    /**
     * Allow OID4VCI notifications (`credential_accepted`, `credential_failure`, `credential_deleted`)
     * for the returned credentials. With `false`, `sendCredentialNotification` skips them.
     * When the W3C subject check of `holderDidUrl` fails, `credential_failure` is sent for each
     * credential before the error is thrown.
     * @default true
     */
    sendNotification?: boolean

    // TODO: cNonce should maybe be provided separately (multiple calls can have different c_nonce values)
    accessToken: OpenId4VciRequestTokenResponse
  }) {
    const agent = this.assertAndGetAgent()
    const offeredCredentialsToRequest = getOfferedCredentials(
      credentialConfigurationIdsToRequest ?? [
        resolvedCredentialOffer.credentialOfferPayload.credential_configuration_ids[0],
      ],
      resolvedCredentialOffer.offeredCredentialConfigurations
    ) as OpenId4VciCredentialConfigurationSupportedWithFormats

    if (Object.keys(offeredCredentialsToRequest).length === 0) {
      throw new Error(
        `Parameter 'credentialConfigurationIdsToRequest' with values ${credentialConfigurationIdsToRequest} is not a credential_configuration_id in the credential offer.`
      )
    }

    const credentialConfigurationIds = Object.keys(offeredCredentialsToRequest)

    if (holderDidUrl) {
      try {
        await assertOfferAcceptsHolderDid(agent.context, resolvedCredentialOffer, credentialConfigurationIds, {
          holderDidUrl,
          bindingPolicy,
        })
      } catch (error) {
        throw readableHolderError(error) ?? error
      }
    }

    try {
      const { credentials, deferredCredentials, dpop } = await agent.openid4vc.holder.requestCredentials({
        resolvedCredentialOffer,
        ...accessToken,
        clientId,
        credentialConfigurationIds,
        verifyCredentialStatus: false,
        allowedProofOfPossessionSignatureAlgorithms: [
          Kms.KnownJwaSignatureAlgorithms.ES256,
          Kms.KnownJwaSignatureAlgorithms.EdDSA,
        ],
        credentialBindingResolver: await getCredentialBindingResolver({
          pidSchemes,
          requestBatch,
          holderDidUrl,
          bindingPolicy,
        }),
      })

      const notificationContexts = createNotificationContexts({
        enabled: sendNotification,
        metadata: resolvedCredentialOffer.metadata,
        tokenResponse: accessToken,
        dpop,
        credentials,
      })

      if (holderDidUrl && bindingPolicy !== 'prefer') {
        try {
          assertW3cCredentialsBoundToHolderDid(
            credentials.map((credential) => credential.record),
            holderDidUrl
          )
        } catch (error) {
          // None of the credentials can be stored, so tell the issuer that each of them failed
          await this.notify(notificationContexts.map((context) => ({ context, event: 'credential_failure' })))
          throw error
        }
      }

      return {
        deferredCredentials,
        credentials: await this.parseCredentialResponses(
          credentials,
          resolvedCredentialOffer.metadata,
          notificationContexts
        ),
      }
    } catch (error) {
      // TODO: if one biometric operation fails it will fail the whole credential receiving. We should have more control so we
      // can retry e.g. the second credential
      // Handle biometric authentication errors
      throw BiometricAuthenticationError.tryParseFromError(error) ?? readableHolderError(error) ?? error
    }
  }

  /**
   * Sends an OID4VCI notification (OpenID4VCI 1.0 §11) to the issuer of a credential received with
   * `receiveCredentialFromOpenId4VciOffer`: `credential_accepted` after storing it, `credential_failure`
   * when it could not be stored, or `credential_deleted` when the user deleted or declined it.
   *
   * Never throws: the result says whether the notification was sent, skipped (no `notification_endpoint`,
   * no `notification_id`, `sendNotification: false`, or an expired access token) or failed, with the
   * issuer's HTTP status and error code. Uses the access token of the issuance, so it only works until
   * that token expires (CREDEBL issuers default to 3600 seconds, with no refresh token).
   */
  public async sendCredentialNotification({
    credential,
    event,
  }: {
    credential: NotifiableCredential
    event: CredentialNotificationEvent
  }): Promise<CredentialNotificationResult> {
    const [result] = await this.sendCredentialNotifications({ notifications: [{ credential, event }] })
    return result
  }

  /**
   * Like `sendCredentialNotification` for several credentials. Sends one at a time, in order; after a
   * notification times out, the remaining ones are skipped.
   */
  public async sendCredentialNotifications({
    notifications,
  }: {
    notifications: Array<{ credential: NotifiableCredential; event: CredentialNotificationEvent }>
  }): Promise<CredentialNotificationResult[]> {
    return await this.notify(
      notifications.map(({ credential, event }) => ({ context: credential.notification, event }))
    )
  }

  /**
   * Stores the credentials returned by `receiveCredentialFromOpenId4VciOffer` one at a time, then sends
   * `credential_accepted` for each stored credential and `credential_failure` for each one that could
   * not be stored. Never throws: check `stored` (and `error`) on each result.
   */
  public async storeOpenIdCredentialsAndNotify<
    Credential extends NotifiableCredential & { credential: OpenId4VciCredentialResponse['record'] },
  >({
    credentials,
    matcher = 'ubique',
  }: {
    credentials: Credential[]
    matcher?: DigitalCredentialsApiMatcher
  }): Promise<Array<StoreAndNotifyResult<Credential>>> {
    const agent = this.assertAndGetAgent()
    return await storeCredentialsAndNotify({
      holder: agent.modules.openid4vc.holder,
      logger: agent.config.logger,
      timeoutMs: this.configuration?.notificationTimeoutMs ?? DEFAULT_NOTIFICATION_TIMEOUT_MS,
      credentials,
      // storeOpenIdCredential rejects unsupported record types, which is reported as credential_failure
      store: ({ credential }) => this.storeOpenIdCredential(credential as OpenIdCredentialRecord, matcher),
    })
  }

  private async notify(
    notifications: Array<{ context?: OpenId4VciNotificationContext; event: CredentialNotificationEvent }>
  ) {
    const agent = this.assertAndGetAgent()
    return await sendCredentialNotifications({
      holder: agent.modules.openid4vc.holder,
      logger: agent.config.logger,
      timeoutMs: this.configuration?.notificationTimeoutMs ?? DEFAULT_NOTIFICATION_TIMEOUT_MS,
      notifications,
    })
  }

  public async storeOpenIdCredential(
    cred: OpenIdCredentialRecord,
    matcher: DigitalCredentialsApiMatcher = 'ubique'
  ): Promise<void> {
    const agent = this.assertAndGetAgent()
    if (cred instanceof W3cCredentialRecord) {
      await agent.dependencyManager.resolve(W3cCredentialRepository).save(agent.context, cred)
    } else if (cred instanceof W3cV2CredentialRecord) {
      await agent.dependencyManager.resolve(W3cV2CredentialRepository).save(agent.context, cred)
    } else if (cred instanceof SdJwtVcRecord) {
      await agent.dependencyManager.resolve(SdJwtVcRepository).save(agent.context, cred)
    } else if (cred instanceof MdocRecord) {
      await agent.dependencyManager.resolve(MdocRepository).save(agent.context, cred)
    } else {
      throw new Error('Credential type is not supported')
    }
    this.registerCredentialsForDcApi(matcher)
  }

  public async acquireAuthorizationCodeAccessToken({
    resolvedCredentialOffer,
    codeVerifier,
    authorizationCode,
    clientId,
    redirectUri,
  }: {
    resolvedCredentialOffer: OpenId4VciResolvedCredentialOffer
    codeVerifier?: string
    authorizationCode: string
    clientId: string
    redirectUri?: string
  }) {
    const agent = this.assertAndGetAgent()
    const response = await withReadableErrors(() =>
      agent.modules.openid4vc.holder.requestToken({
        resolvedCredentialOffer,
        code: authorizationCode,
        codeVerifier,
        redirectUri,
        clientId,
      })
    )
    return response
  }

  // Proofs
  public async getCredentialsForProofRequest({
    uri,
    requestPayload,
    allowUntrustedFederation = true,
    origin,
    trustedX509Entities,
    preferredLocale,
    selectedCredentialsId,
  }: GetCredentialsForProofRequestOptions) {
    const agent = this.assertAndGetAgent()

    let request: string | Record<string, unknown>
    if (uri) {
      request = uri
    } else if (requestPayload) {
      request = requestPayload
    } else {
      throw new Error('Either requestPayload or uri must be provided')
    }

    agent.config.logger.info('Receiving openid request', {
      request,
    })

    const resolved = await agent.modules.openid4vc.holder.resolveOpenId4VpAuthorizationRequest(request, {
      origin,
    })

    const { authorizationRequestPayload } = resolved
    const clientMetadata = authorizationRequestPayload.client_metadata
    const verifier = {
      entity_id: authorizationRequestPayload.client_id ?? `web-origin:${origin}`,
      uri:
        typeof authorizationRequestPayload.response_uri === 'string'
          ? new URL(authorizationRequestPayload.response_uri).origin
          : undefined,
      logo_uri: clientMetadata?.logo_uri,
      organization_name: clientMetadata?.client_name,
    }
    let formattedSubmission: FormattedSubmission
    if (resolved.presentationExchange) {
      formattedSubmission = formatDifPexCredentialsForRequest(
        resolved.presentationExchange.credentialsForRequest,
        resolved.presentationExchange.definition as DifPresentationExchangeDefinitionV2,
        preferredLocale
      )
    } else if (resolved.dcql) {
      formattedSubmission = formatDcqlCredentialsForRequest(resolved.dcql.queryResult)
    } else {
      throw new Error('No presentation exchange or dcql found in authorization request.')
    }

    return {
      ...resolved.presentationExchange,
      ...resolved.dcql,
      origin,
      verifier: {
        hostName: verifier.uri,
        entityId: verifier.entity_id,
        logo: verifier.logo_uri
          ? {
              url: verifier.logo_uri,
            }
          : undefined,
        name: verifier.organization_name,
      },
      authorizationRequest: resolved.authorizationRequestPayload,
      formattedSubmission,
      transactionData: resolved.transactionData,
    } as const
  }

  public async shareProof({
    resolvedRequest,
    selectedCredentials,
    acceptTransactionData,
  }: {
    resolvedRequest: CredentialsForProofRequest
    selectedCredentials: { [inputDescriptorId: string]: string }
    acceptTransactionData?: boolean
  }) {
    const agent = this.assertAndGetAgent()
    const { authorizationRequest } = resolvedRequest
    if (
      !resolvedRequest.credentialsForRequest?.areRequirementsSatisfied &&
      !resolvedRequest.queryResult?.can_be_satisfied
    ) {
      throw new Error('Requirements from proof request are not satisfied')
    }
    const presentationExchangeCredentials = resolvedRequest.credentialsForRequest
      ? Object.fromEntries(
          await Promise.all(
            resolvedRequest.credentialsForRequest.requirements.flatMap((requirement) =>
              requirement.submissionEntry.slice(0, requirement.needsCount).map(async (entry) => {
                const credentialId = selectedCredentials[entry.inputDescriptorId]
                const credential =
                  entry.verifiableCredentials.find((vc) => vc.credentialRecord.id === credentialId) ??
                  entry.verifiableCredentials[0]

                return [entry.inputDescriptorId, [credential]]
              })
            )
          )
        )
      : undefined

    const dcqlCredentials = resolvedRequest.queryResult
      ? Object.fromEntries(
          await Promise.all(
            Object.entries(
              Object.keys(selectedCredentials).length > 0
                ? getSelectedCredentialsForRequest(resolvedRequest.queryResult, selectedCredentials)
                : agent.modules.openid4vc.holder.selectCredentialsForDcqlRequest(resolvedRequest.queryResult)
            ).map(async ([queryCredentialId, credentials]) => {
              return [queryCredentialId, credentials]
            })
          )
        )
      : undefined

    const result = await agent.modules.openid4vc.holder.acceptOpenId4VpAuthorizationRequest({
      authorizationRequestPayload: authorizationRequest,
      presentationExchange: presentationExchangeCredentials
        ? {
            credentials: presentationExchangeCredentials,
          }
        : undefined,
      dcql: dcqlCredentials
        ? {
            credentials: dcqlCredentials,
          }
        : undefined,
      transactionData: undefined,
      origin: resolvedRequest.origin,
    })

    if (result.serverResponse && (result.serverResponse.status < 200 || result.serverResponse.status > 299)) {
      agent.config.logger.error('Error while accepting authorization request', {
        authorizationRequest,
        response: result.authorizationResponse,
        responsePayload: result.authorizationResponsePayload,
      })
      throw new Error(
        `Error while accepting authorization request. ${JSON.stringify(result.serverResponse.body, null, 2)}`
      )
    }

    return result
  }

  public async getSubmissionForMdocDocumentRequest(encodedDeviceRequest: Uint8Array) {
    const agent = this.assertAndGetAgent()

    const deviceRequest = DeviceRequest.decode(encodedDeviceRequest)

    const matchingDocTypeRecords = await agent.mdoc.findAllByQuery({
      $or: deviceRequest.docRequests.map((request) => ({
        docType: request.itemsRequest.docType,
      })),
    })

    const mdocs = matchingDocTypeRecords.map((record) => ({
      credential: getCredentialForDisplay(record),
      mdoc: record.firstCredential,
      issuerSignedDocument: record.firstCredential.issuerSigned,
    }))

    const entries: FormattedSubmissionEntry[] = deviceRequest.docRequests.map(
      (docRequest): FormattedSubmissionEntry => {
        const matchingMdocs = mdocs
          .map((mdoc) => {
            if (mdoc.mdoc.docType !== docRequest.itemsRequest.docType) return undefined

            try {
              const disclosedNamespaces = limitDisclosureToDeviceRequestNameSpaces(
                mdoc.issuerSignedDocument,
                docRequest
              )

              return {
                ...mdoc,
                disclosedNameSpaces: disclosedNamespaces,
              }
            } catch (_error) {
              return undefined
            }
          })
          .filter((m): m is NonNullable<typeof m> => m !== undefined)

        if (matchingMdocs.length === 0) {
          const requestedAttributePaths = Array.from(docRequest.itemsRequest.namespaces.values()).flatMap((value) =>
            Array.from(value.keys()).map((key) => [key])
          )

          return {
            inputDescriptorId: docRequest.itemsRequest.docType,
            isSatisfied: false,
            name: docRequest.itemsRequest.docType,
            requestedAttributePaths,
          }
        }

        return {
          // input descriptor id is doctype
          inputDescriptorId: docRequest.itemsRequest.docType,
          isSatisfied: true,
          credentials: matchingMdocs.map((matchingMdoc): FormattedSubmissionEntrySatisfiedCredential => {
            const disclosedAttributePaths = Array.from(matchingMdoc.disclosedNameSpaces.entries()).flatMap(
              ([namespace, value]) => value.map((issuerSignedItem) => [namespace, issuerSignedItem.elementIdentifier])
            )

            const disclosedNamespaces = Object.fromEntries(
              Array.from(matchingMdoc.disclosedNameSpaces.entries()).map(([namespace, value]) => [
                namespace,
                Object.fromEntries(
                  value.map((issuerSignedItem) => [
                    issuerSignedItem.elementIdentifier,
                    // TODO: what is element value here?
                    issuerSignedItem.elementValue,
                  ])
                ),
              ])
            )
            const { attributes, metadata } = getAttributesAndMetadataForMdocPayload(
              disclosedNamespaces,
              matchingMdoc.mdoc
            )

            return {
              credential: matchingMdoc.credential,
              disclosed: {
                attributes,
                metadata,
                paths: disclosedAttributePaths,
              },
            }
          }) as [FormattedSubmissionEntrySatisfiedCredential, ...FormattedSubmissionEntrySatisfiedCredential[]],
        }
      }
    )

    return {
      areAllSatisfied: entries.every((entry) => entry.isSatisfied),
      entries,
    }
  }

  public async signAndStoreCredential({
    format,
    payload,
  }: {
    format: 'sd-jwt'
    payload: SdJwtVcSignOptions<SdJwtVcPayload>
  }) {
    const agent = this.assertAndGetAgent()

    if (format === 'sd-jwt') {
      const credential = await agent.sdJwtVc.sign(payload)
      const record = await agent.sdJwtVc.store({ record: SdJwtVcRecord.fromSdJwtVc(credential) })
      return record
    }

    throw new Error(`Unsupported format ${format}`)
  }

  // DCAPI

  public async resolveRequestForDcApi(args: { request: DigitalCredentialsRequest }) {
    const agent = this.assertAndGetAgent()
    const { request } = args

    // Determine the raw provider request payload
    const providerRequest = extractProviderRequest(request)

    // Parse into authorization payload
    const authorizationPayload = typeof providerRequest === 'string' ? JSON.parse(providerRequest) : providerRequest

    // Fetch credentials matching the authorization request
    const result = await this.getCredentialsForProofRequest({
      requestPayload: authorizationPayload,
      origin: request.origin,
    })

    ensureSingleCredentialRequest(result)

    agent.config.logger.debug('Resolved Digital Credentials API request', {
      result,
    })

    // Filter down to only the selected credential
    applySelectedCredentialFilter(result, request.selectedEntry.credentialId)

    return {
      ...result,
      verifier: {
        ...result.verifier,
        hostName: getHostNameFromUrl(request.origin),
      },
    }
  }

  public async sendResponseForDcApi(args: {
    resolvedRequest: CredentialsForProofRequest
    dcRequest: DigitalCredentialsRequest
    protocol: string
    credentialId: string
  }) {
    const agent = this.assertAndGetAgent()
    const { resolvedRequest, dcRequest, protocol, credentialId } = args

    const entry = resolvedRequest.formattedSubmission.entries[0]

    if (!entry?.isSatisfied) {
      agent.config.logger.debug('Invalid DC API response state', {
        resolvedRequest,
        dcRequest,
      })
      throw new Error('Expected the Digital Credentials API request to be satisfied')
    }

    if (!credentialId) {
      agent.config.logger.debug('No credential id found for DC API', {
        resolvedRequest,
        dcRequest,
      })
      throw new Error('No credential id found for DC API')
    }

    const result = await this.shareProof({
      resolvedRequest,
      selectedCredentials: {
        [entry.inputDescriptorId]: credentialId,
      },
    })

    agent.config.logger.debug('Sending Digital Credentials API response', {
      result,
    })

    sendResponse({
      response: JSON.stringify({
        protocol,
        data: result.authorizationResponse,
      }),
    })
  }

  public async registerCredentialsForDcApi(matcher: DigitalCredentialsApiMatcher = 'ubique') {
    const agent = this.assertAndGetAgent()

    if (Platform.OS === 'ios') return

    const mdocRecords = await agent.mdoc.getAll()
    const sdJwtVcRecords = await agent.sdJwtVc.getAll()

    const loadImage = (source?: string | number) =>
      source ? loadCachedImageAsBase64DataUrl(agent.config.logger, source) : undefined
    // Loaded at most once, and only when a credential needs it
    let fallbackIcon: ReturnType<typeof loadImage>
    const loadFallbackIcon = () => {
      fallbackIcon ??= loadImage(this.configuration.dcApiFallbackIcon)
      return fallbackIcon
    }
    // An image that cannot be loaded is logged, and the next one is used
    const loadIcon = async (display: CredentialDisplay) =>
      (await loadImage(display.backgroundImage?.url)) ??
      (await loadImage(display.issuer.logo?.url)) ??
      (await loadFallbackIcon())

    const mdocCredentials = mdocRecords.map(async (record): Promise<CredentialItem> => {
      const mdoc = record.firstCredential
      const { display } = getCredentialForDisplay(record)

      const iconDataUrl = await loadIcon(display)

      return {
        id: record.id,
        credential: {
          doctype: mdoc.docType,
          format: 'mso_mdoc',
          namespaces: mapMdocAttributes(mdoc.issuerSignedNamespaces),
        },
        display: {
          title: display.name,
          subtitle: `Issued by ${display.issuer.name}`,
          claims: mapMdocAttributesToClaimDisplay(mdoc.issuerSignedNamespaces),
          iconDataUrl,
        },
      } as const
    })

    const sdJwtCredentials = sdJwtVcRecords.map(async (record): Promise<CredentialItem> => {
      const sdJwtVc = record.firstCredential
      const { display } = getCredentialForDisplay(record)

      const iconDataUrl = await loadIcon(display)

      return {
        id: record.id,
        credential: {
          vct: record.getTags().vct,
          format: 'dc+sd-jwt',
          // biome-ignore lint/suspicious/noExplicitAny: no explanation
          claims: sdJwtVc.prettyClaims as any,
        },
        display: {
          title: display.name,
          subtitle: `Issued by ${display.issuer.name}`,
          claims: mapSdJwtAttributesToClaimDisplay(sdJwtVc.prettyClaims),
          iconDataUrl,
        },
      } as const
    })

    const credentials = await Promise.all([...sdJwtCredentials, ...mdocCredentials])
    agent.config.logger.trace('Registering credentials for Digital Credentials API')

    await registerCredentials({
      credentials,
      matcher,
    })
  }
}
