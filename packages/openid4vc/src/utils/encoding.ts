import {
  ClaimFormat,
  SdJwtVcRecord,
  type VerifiableCredential,
  W3cCredentialRecord,
  W3cV2CredentialRecord,
} from '@credo-ts/core'

export function encodeCredential(credential: VerifiableCredential): Record<string, unknown> | string {
  return credential.encoded
}

export function credentialRecordFromCredential(credential: VerifiableCredential) {
  if (credential.claimFormat === ClaimFormat.SdJwtDc) {
    return new SdJwtVcRecord({
      credentialInstances: [
        {
          compactSdJwtVc: credential.compact,
        },
      ],
      typeMetadata: credential.typeMetadata,
    })
  }

  if (credential.claimFormat === ClaimFormat.MsoMdoc) {
    return new W3cCredentialRecord({
      credentialInstances: [
        {
          credential: credential.encoded,
        },
      ],
      tags: {},
    })
  }

  if (
    credential.claimFormat === ClaimFormat.DiVc ||
    credential.claimFormat === ClaimFormat.JwtW3cVc ||
    credential.claimFormat === ClaimFormat.SdJwtW3cVc
  ) {
    return W3cV2CredentialRecord.fromCredential(credential)
  }

  return new W3cCredentialRecord({
    credentialInstances: [
      {
        credential: credential.encoded,
      },
    ],
    tags: {},
  })
}
