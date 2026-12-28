const winston = require('winston');
const { redactSensitiveData } = require('./modelPrivacy');

const redactFormat = winston.format((info) => {
  const safe = redactSensitiveData(info);
  const splat = info[Symbol.for('splat')];
  if (Array.isArray(splat)) {
    safe[Symbol.for('splat')] = redactSensitiveData(splat);
  }
  return safe;
});

const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.errors({ stack: true }),
    redactFormat(),
    winston.format.json()
  ),
  defaultMeta: { service: 'codedna-gateway' },
  transports: [
    new winston.transports.Console({
      format: winston.format.combine(
        winston.format.colorize(),
        winston.format.printf(({ timestamp, level, message, service, stack }) => {
          return `[${timestamp}] ${level} [${service}]: ${message} ${stack ? '\n' + stack : ''}`;
        })
      )
    })
  ]
});

module.exports = logger;
