function requireProductionConfiguration(env = process.env) {
  if (env.NODE_ENV !== 'production') return;
  const secret = env.JWT_SECRET || '';
  if (secret.length < 32 || /^(?:change|replace|your[-_ ]|example|placeholder|secret|codedna|development|test)/i.test(secret)
      || new Set(secret).size < 10) {
    throw new Error('Production requires a strong, unique JWT_SECRET of at least 32 characters.');
  }
  if (!env.MONGO_URI || !/^mongodb(?:\+srv)?:\/\//i.test(env.MONGO_URI.trim())) {
    throw new Error('Production requires an explicit MONGO_URI.');
  }
}

function requireDefenseConfiguration(env = process.env) {
  if (env.CODEDNA_PROFILE !== 'defense') return;
  if (env.NODE_ENV !== 'development') throw Error('Defense requires NODE_ENV=development.');
  requireProductionConfiguration({ ...env, NODE_ENV: 'production' });
  if (!/^mongodb:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}\/codedna_defense(?:_[a-z0-9]{1,24})?$/.test(env.MONGO_URI))
    throw Error('Defense requires an explicit loopback codedna_defense MongoDB database.');
  if (!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(env.CLIENT_URL || '') ||
      env.CLIENT_URL !== env.CODEDNA_VIVA_PARTICIPANT_ORIGIN)
    throw Error('Set matching loopback CLIENT_URL and participant origin.');
  const path=require('node:path');
  const keyDir=env.CODEDNA_REPORT_KEY_DIR||'';
  const relative=path.relative(path.resolve(__dirname,'../../..'),keyDir);
  if (!path.isAbsolute(keyDir)||(!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)))
    throw Error('Set an absolute CODEDNA_REPORT_KEY_DIR outside the source tree.');
  if (!['disabled','enabled'].includes(env.CODEDNA_VIVA_ALLOW_SYNTHETIC_ANSWERS))
    throw Error('Declare the synthetic answer processing policy explicitly.');
}
module.exports = { requireProductionConfiguration, requireDefenseConfiguration };
