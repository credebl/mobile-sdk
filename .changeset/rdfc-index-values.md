---
'@credebl/ssi-mobile-core': patch
'@credebl/ssi-mobile-didcomm': patch
'@credebl/ssi-mobile-openid4vc': patch
---

Security: reject JSON-LD `@index` values in `eddsa-rdfc-2022` credentials. The proof does not cover them, so they could be added or changed after signing, for example by turning an array into an index map, and the credential was still verified. `eddsa-jcs-2022` is not affected.

**Update the patch in your app.** The fix is in `patches/@credo-ts__core@0.7.5.patch`, which is not part of the published packages. If your app applies the Credo patches of this repository, copy that file again. Updating the SDK packages is not enough.

Credentials with `@index` values are rejected even if they were not changed. Property-based indexes are still accepted, because the proof covers them.
