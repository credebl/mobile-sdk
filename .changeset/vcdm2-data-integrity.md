---
'@credebl/ssi-mobile-core': minor
'@credebl/ssi-mobile-openid4vc': minor
---

Receive, store, list, tag, delete and present VCDM 2.0 `ldp_vc` credentials with W3C Data Integrity proofs (`eddsa-jcs-2022` and `eddsa-rdfc-2022`).

- VCDM 2.0 credentials are stored as `W3cV2CredentialRecord`. `CredentialRecord.W3c` covers both W3C data models.
- `useW3cV2CredentialRecords` and `useW3cV2CredentialRecordById` give access to them in React. `CredentialsProvider` includes their provider.
- `getCredentialForDisplay` supports them. `CredentialForDisplay` can now have a `W3cV2CredentialRecord` as `record`, and `di_vc`, `vc+jwt` or `vc+sd-jwt` as `claimFormat`.
- New holder keys for `ldp_vc` credentials are Ed25519 keys when the issuer accepts `EdDSA`, whatever the order of its algorithms. Presentations of these credentials need an Ed25519 key.
- The `require` policy of `holderDidUrl` also checks the subject of VCDM 2.0 credentials.

Apps must apply the updated patches to `@credo-ts/core` and `@credo-ts/openid4vc` 0.7.4 and install `rdf-canonize` 5. No `crypto.subtle` polyfill is needed. See the README of `@credebl/ssi-mobile-openid4vc`.
