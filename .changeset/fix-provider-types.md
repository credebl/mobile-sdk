---
'@credebl/ssi-mobile-core': patch
'@credebl/ssi-mobile-didcomm': patch
'@credebl/ssi-mobile-openid4vc': patch
---

Fix a syntax error in the published type declarations: `MobileSDK.AppProvider`, `DidCommSDK.DidCommProvider` and `OpenID4VCSDK.OpenIDProvider` had the return type `(void 0).Element`. They now return `ReactElement`.

`@credebl/digilocker-mobile` is no longer released from this repository. It has moved to `sovio-id/wallet-sdk` and is published as `@sovio-id/digilocker-mobile`: install that package instead.
