---
'@credebl/ssi-mobile-core': patch
'@credebl/ssi-mobile-didcomm': minor
'@credebl/ssi-mobile-openid4vc': patch
---

Correct the supported React Native versions, which are limited by the native bindings on iOS: `>=0.76 <0.87` for the core and openid4vc packages, and `>=0.76 <0.84` for didcomm.

`@openwallet-foundation/askar-react-native` 0.6.1 and `@hyperledger/anoncreds-react-native` 0.4.1 are now required. Update them in your app: with the previous versions, apps on React Native 0.84 and later stop at startup.
