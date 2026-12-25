---
'@credebl/ssi-mobile-core': patch
'@credebl/ssi-mobile-didcomm': patch
'@credebl/ssi-mobile-openid4vc': patch
---

Fix release builds on Hermes versions without `String.prototype.isWellFormed`, such as the one of React Native 0.81, with `@scure/base` 2.2.0 or later. Receiving a credential failed with `Could not decode data from utf8 string`. Debug builds were not affected.
