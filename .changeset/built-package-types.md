---
'@credebl/ssi-mobile-core': patch
'@credebl/ssi-mobile-didcomm': patch
'@credebl/ssi-mobile-openid4vc': patch
---

Fix the published type declarations and type exports:

- Apps that type check without `skipLibCheck` no longer get errors from the declarations of the SDK. These now use the React types of the app instead of a bundled copy.
- Types of Credo, such as `KeyDidCreateOptions` and `AnonCredsProof`, are exported as types only. Strict ESM loaders, such as Node.js and Bun, refused to load the packages because of them.
