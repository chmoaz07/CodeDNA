class ProviderError extends Error {
  constructor(code, metadata = {}) {
    super(code);
    this.code = code;
    this.metadata = metadata;
  }
}

module.exports = { ProviderError };
