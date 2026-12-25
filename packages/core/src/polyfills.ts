/**
 * Hermes may not have `String.prototype.isWellFormed`. `@scure/base`, which Credo uses for UTF-8, has a fallback, but
 * Metro removes it from release builds: it evaluates `typeof ''.isWellFormed` on the build machine, where Node.js has the
 * method. Every UTF-8 conversion then throws, for example when a credential is received.
 * See https://github.com/paulmillr/scure-base/issues/54
 *
 * Metro must not be able to evaluate this check as well, so do not write it with a string literal.
 */
if (!('isWellFormed' in String.prototype)) {
  Object.defineProperty(String.prototype, 'isWellFormed', {
    configurable: true,
    writable: true,
    value: function isWellFormed(this: unknown) {
      try {
        // Throws for a lone surrogate. Use the result, or the bundler removes the call.
        return encodeURI(String(this)) !== null
      } catch {
        return false
      }
    },
  })
}
