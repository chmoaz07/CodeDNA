function requireDemoConfiguration(passwordNames) {
  if (process.env.NODE_ENV !== 'development' || process.env.ENABLE_DEMO_SEED !== 'true') {
    throw new Error('Demo commands require NODE_ENV=development and ENABLE_DEMO_SEED=true.');
  }
  if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/codedna_demo(?:\?[A-Za-z0-9=&_-]+)?$/.test(process.env.MONGO_URI || '')) {
    throw new Error('Demo commands require an explicit local codedna_demo database.');
  }
  for (const name of passwordNames) {
    const value = process.env[name];
    if (typeof value !== 'string' || value.length < 14 || new Set(value).size < 8) {
      throw new Error(`Set a unique demo password of at least 14 characters in ${name}.`);
    }
  }
}

module.exports = { requireDemoConfiguration };
