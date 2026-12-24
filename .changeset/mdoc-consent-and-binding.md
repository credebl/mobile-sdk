---
'@credebl/ssi-mobile-core': patch
'@credebl/ssi-mobile-didcomm': patch
'@credebl/ssi-mobile-openid4vc': patch
---

Fix the consent details and the key binding of mdocs:

- `disclosed` of a presentation exchange request, such as ISO 18013-7 Annex B, has only the requested mdoc attributes. It had all attributes of the credential, although only the requested ones were shared.
- `disclosed.paths`, and so `getDisclosedAttributeNamesForDisplay`, includes mdoc attributes whose value is `false` or a date. They were shared but not listed.
- An mdoc offer is accepted when the issuer lists DID methods next to `jwk` or `cose_key`, or lists no binding methods. The SDK chose a DID, which mdocs do not support.
