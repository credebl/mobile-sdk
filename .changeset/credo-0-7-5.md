---
'@credebl/ssi-mobile-core': patch
'@credebl/ssi-mobile-didcomm': patch
'@credebl/ssi-mobile-openid4vc': patch
---

Update Credo to 0.7.5, and limit `@owf/mdoc` to `>=0.8.1 <0.8.3` like Credo does, so that only one version of `@owf/cose` is installed.

Apps must update their own `@credo-ts` packages to 0.7.5 and replace the 0.7.4 patches with the ones for 0.7.5.
