import { JSONPath } from '@astronautlabs/jsonpath'
import {
  ClaimFormat,
  type DcqlQueryResult,
  type DifPexCredentialsForRequest,
  type DifPresentationExchangeDefinitionV2,
  type MdocNameSpaces,
} from '@credo-ts/core'
import {
  type FormattedSubmission,
  type FormattedSubmissionEntry,
  type FormattedSubmissionEntrySatisfiedCredential,
  getAttributesAndMetadataForMdocPayload,
  getAttributesAndMetadataForSdJwtPayload,
  getCredentialForDisplay,
  getDisclosedAttributePathArrays,
} from './display'

/** Every disclosed element, also when its value is `false`, or a date or bytes, which have no attribute paths of their own. */
const getDisclosedMdocElementPaths = (namespaces: MdocNameSpaces) =>
  Object.entries(namespaces).flatMap(([namespace, elements]) =>
    Object.keys(elements).map((element) => [namespace, element])
  )

export type NonEmptyArray<T> = [T, ...T[]]

export type TrustedX509Entity = { certificate: string; name: string; logoUri: string; url: string }

export type GetCredentialsForProofRequestOptions = {
  requestPayload?: Record<string, unknown>
  uri?: string
  allowUntrustedFederation?: boolean
  origin?: string
  trustedX509Entities?: TrustedX509Entity[]
  preferredLocale?: string
  selectedCredentialsId?: string[]
}

export function formatDifPexCredentialsForRequest(
  credentialsForRequest: DifPexCredentialsForRequest,
  definition: DifPresentationExchangeDefinitionV2,
  preferredLocale?: string
): FormattedSubmission {
  const entries = credentialsForRequest.requirements.flatMap((requirement) => {
    // We take the first needsCount entries. Even if not satisfied we will just show these first entries as missing (otherwise it becomes too complex)
    // If selection is possible they can choose alternatives within that (otherwise it becomes too complex)
    const submissionEntries = requirement.submissionEntry.slice(0, requirement.needsCount)

    return submissionEntries.map((submission): FormattedSubmissionEntry => {
      if (submission.verifiableCredentials.length >= 1) {
        return {
          inputDescriptorId: submission.inputDescriptorId,
          name: submission.name,
          description: submission.purpose,
          isSatisfied: true,
          credentials: submission.verifiableCredentials.map(
            (verifiableCredential): FormattedSubmissionEntrySatisfiedCredential => {
              const credentialForDisplay = getCredentialForDisplay(
                verifiableCredential.credentialRecord,
                preferredLocale
              )

              // By default the whole credential is disclosed
              let disclosed: FormattedSubmissionEntrySatisfiedCredential['disclosed']
              if (verifiableCredential.claimFormat === ClaimFormat.SdJwtDc) {
                const { attributes, metadata } = getAttributesAndMetadataForSdJwtPayload(
                  verifiableCredential.disclosedPayload
                )
                disclosed = {
                  attributes,
                  metadata,
                  paths: getDisclosedAttributePathArrays(attributes, 2),
                }
              } else if (verifiableCredential.claimFormat === ClaimFormat.MsoMdoc) {
                // Credo already limited the payload to the requested elements
                const namespaces = verifiableCredential.disclosedPayload
                disclosed = {
                  ...getAttributesAndMetadataForMdocPayload(
                    namespaces,
                    verifiableCredential.credentialRecord.firstCredential
                  ),
                  paths: getDisclosedMdocElementPaths(namespaces),
                }
              } else {
                disclosed = {
                  attributes: credentialForDisplay.attributes,
                  metadata: credentialForDisplay.metadata,
                  paths: getDisclosedAttributePathArrays(credentialForDisplay.attributes, 2),
                }
              }

              return {
                credential: credentialForDisplay,
                disclosed,
              }
            }
          ) as NonEmptyArray<FormattedSubmissionEntrySatisfiedCredential>,
        }
      }

      // Try to determine requested attributes for credential
      const inputDescriptor = definition.input_descriptors.find(({ id }) => id === submission.inputDescriptorId)
      const requestedAttributePaths =
        inputDescriptor?.constraints?.fields
          ?.map((a) =>
            simplifyJsonPath(a.path[0], inputDescriptor.format?.mso_mdoc ? ClaimFormat.MsoMdoc : undefined)?.filter(
              (entry): entry is string => entry !== null
            )
          )
          .filter((path): path is string[] => path !== undefined) ?? []

      const docType = inputDescriptor?.format?.mso_mdoc ? inputDescriptor.id : undefined
      const vctField = inputDescriptor?.format?.['vc+sd-jwt']
        ? inputDescriptor.constraints.fields?.find((field) => field.path.includes('$.vct'))
        : undefined
      const vct = (vctField?.filter?.const ?? vctField?.filter?.enum?.[0]) as string | undefined

      return {
        inputDescriptorId: submission.inputDescriptorId,
        name: requirement.name ?? docType ?? vct?.replace('https://', ''),
        description: requirement.purpose,
        isSatisfied: false,
        requestedAttributePaths: requestedAttributePaths,
      }
    })
  })

  return {
    areAllSatisfied: entries.every((entry) => entry.isSatisfied),
    name: credentialsForRequest.name ?? 'unknown',
    purpose: credentialsForRequest.purpose,
    entries,
  }
}

export function formatDcqlCredentialsForRequest(dcqlQueryResult: DcqlQueryResult): FormattedSubmission {
  const credentialSets: NonNullable<DcqlQueryResult['credential_sets']> = dcqlQueryResult.credential_sets ?? [
    // If no credential sets are defined we create a default one with just all the credential options
    {
      required: true,
      options: [dcqlQueryResult.credentials.map((c) => c.id)],
      matching_options: dcqlQueryResult.can_be_satisfied ? [dcqlQueryResult.credentials.map((c) => c.id)] : undefined,
    },
  ]

  const entries: FormattedSubmissionEntry[] = []
  for (const credentialSet of credentialSets) {
    // Take first matching option, otherwise take first option
    for (const credentialId of credentialSet.matching_options?.[0] ?? credentialSet.options[0]) {
      const match = dcqlQueryResult.credential_matches[credentialId]
      const queryCredential = dcqlQueryResult.credentials.find((c) => c.id === credentialId)
      if (!queryCredential) {
        throw new Error(`Credential '${credentialId}' not found in dcql query`)
      }

      if (!match?.success) {
        const placeholderCredential = extractCredentialPlaceholderFromQueryCredential(queryCredential)
        entries.push({
          isSatisfied: false,
          inputDescriptorId: credentialId,
          name: placeholderCredential.credentialName,
          requestedAttributePaths: placeholderCredential.requestedAttributePaths ?? [],
        })
        continue
      }

      const credentials: FormattedSubmissionEntrySatisfiedCredential[] = []

      for (const validMatch of match.valid_credentials) {
        const credentialForDisplay = getCredentialForDisplay(validMatch.record)
        let disclosed: FormattedSubmissionEntrySatisfiedCredential['disclosed']

        if (validMatch.record.type === 'SdJwtVcRecord') {
          // Credo already applied selective disclosure on payload
          const { attributes, metadata } = getAttributesAndMetadataForSdJwtPayload(
            validMatch.claims.valid_claim_sets[0].output
          )
          disclosed = {
            attributes,
            metadata,
            paths: getDisclosedAttributePathArrays(attributes, 2),
          }
        } else if (validMatch.record.type === 'MdocRecord') {
          const namespaces = validMatch.claims.valid_claim_sets[0].output as MdocNameSpaces
          disclosed = {
            ...getAttributesAndMetadataForMdocPayload(namespaces, validMatch.record.firstCredential),
            paths: getDisclosedMdocElementPaths(namespaces),
          }
        } else {
          // All paths disclosed for W3C
          disclosed = {
            attributes: credentialForDisplay.attributes,
            metadata: credentialForDisplay.metadata,
            paths: getDisclosedAttributePathArrays(credentialForDisplay.attributes, 2),
          }
        }

        credentials.push({
          credential: credentialForDisplay,
          disclosed,
        })
      }

      entries.push({
        inputDescriptorId: credentialId,
        credentials: credentials as NonEmptyArray<FormattedSubmissionEntrySatisfiedCredential>,
        isSatisfied: true,
        name: credentials[0].credential.display.name,
      })
    }
  }

  return {
    areAllSatisfied: entries.every((entry) => entry.isSatisfied),
    purpose: credentialSets.map((s) => s.purpose).find((purpose): purpose is string => typeof purpose === 'string'),
    entries,
  }
}

export interface CredentialPlaceholder {
  claimFormat: ClaimFormat
  credentialName?: string
  requestedAttributePaths?: Array<Array<string | number | null>>
}

export function extractCredentialPlaceholderFromQueryCredential(
  credential: DcqlQueryResult['credentials'][number]
): CredentialPlaceholder {
  if (credential.format === 'mso_mdoc') {
    return {
      claimFormat: ClaimFormat.MsoMdoc,
      credentialName: credential.meta?.doctype_value ?? 'Unknown MDoc',
      requestedAttributePaths: credential.claims?.map((c) => ('path' in c ? [c.path[1]] : [c.claim_name])),
    }
  }

  if (credential.format === 'vc+sd-jwt') {
    if (credential.meta && 'type_values' in credential.meta) {
      return {
        claimFormat: ClaimFormat.SdJwtW3cVc,
        requestedAttributePaths: credential.claims?.map((c) => c.path),
      }
    }

    return {
      claimFormat: ClaimFormat.SdJwtDc,
      credentialName: credential.meta?.vct_values?.[0].replace('https://', ''),
      requestedAttributePaths: credential.claims?.map((c) => c.path),
    }
  }

  if (credential.format === 'dc+sd-jwt') {
    return {
      claimFormat: ClaimFormat.SdJwtDc,
      credentialName: credential.meta?.vct_values?.[0].replace('https://', ''),
      requestedAttributePaths: credential.claims?.map((c) => c.path),
    }
  }

  if (credential.format === 'ldp_vc') {
    return {
      claimFormat: ClaimFormat.LdpVc,
      credentialName: credential.meta?.type_values?.[0]?.at(-1)?.replace('https://', ''),
      requestedAttributePaths: credential.claims?.map((c) => c.path),
    }
  }

  return {
    claimFormat: ClaimFormat.JwtVc,
    requestedAttributePaths: credential.claims?.map((c) => c.path),
  }
}

function simplifyJsonPath(path: string, format?: ClaimFormat, filterKeys: string[] = []) {
  try {
    const parsedPath: Array<{
      scope: string
      operation: string
      expression: { type: string; value: string; [key: string]: unknown }
    }> = JSONPath.parse(path)

    if (!Array.isArray(parsedPath)) {
      return null
    }

    const simplified: Array<string | null> = []

    if (format === ClaimFormat.MsoMdoc) {
      if (parsedPath.length === 3) {
        simplified.push(parsedPath[2].expression.value)
      }
    } else {
      for (const entry of parsedPath) {
        // Skip entries we want to remove
        const value = entry.expression.value
        if (['vc', 'vp', 'credentialSubject'].includes(value)) {
          continue
        }

        // Remove root
        if (entry.expression.type === 'root') {
          continue
        }

        if (
          entry.expression.type === 'wildcard' ||
          (entry.expression.type === 'numeric_literal' && !Number.isNaN(value))
        ) {
          // Replace wildcards and numeric indices with null
          simplified.push(null)
        }

        if (entry.expression.type === 'identifier' || entry.expression.type === 'string_literal') {
          // Return the identifier value for normal entries
          simplified.push(value)
        }
      }
    }

    if (filterKeys.some((key) => simplified.includes(key))) {
      return null
    }

    return simplified
  } catch (_error) {
    return null
  }
}
