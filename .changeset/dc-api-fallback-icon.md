---
'@credebl/ssi-mobile-core': patch
'@credebl/ssi-mobile-didcomm': patch
'@credebl/ssi-mobile-openid4vc': patch
---

Add `dcApiFallbackIcon` to the `OpenID4VCSDK` configuration: the icon in the credential chooser of Android for credentials without a background image and issuer logo, or whose images cannot be loaded. It is a bundled image (`require('./icon.png')`), a URL or a data URL.

When the background image of a credential cannot be loaded, the logo of the issuer is used. The credential had no icon before.
