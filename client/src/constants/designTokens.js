/**
 * src/constants/designTokens.js
 * Single source of truth for CodeDNA v2.0 semantic statuses,
 * zero-duplication 6-layer architecture tokens, and SOLO Taxonomy colors.
 */

export const SEMANTIC_STATUS = {
  pass: '#10b981',
  verified: '#10b981',
  caution: '#f59e0b',
  provisional: '#f59e0b',
  critical: '#f43f5e',
  redFlag: '#f43f5e',
};

export const ARCH_LAYERS = {
  page: {
    key: 'page',
    label: 'UI Page / Screen',
    shortLabel: 'UI Page',
    hex: '#38bdf8',
    tier: 'frontend',
    textClass: 'text-sky-400',
    bgClass: 'bg-sky-500/10',
    borderClass: 'border-sky-500/35',
  },
  state: {
    key: 'state',
    label: 'State / Service',
    shortLabel: 'State / Service',
    hex: '#14b8a6',
    tier: 'frontend',
    textClass: 'text-teal-400',
    bgClass: 'bg-teal-500/10',
    borderClass: 'border-teal-500/35',
  },
  route: {
    key: 'route',
    label: 'API Route',
    shortLabel: 'API Route',
    hex: '#6366f1',
    tier: 'backend',
    textClass: 'text-indigo-400',
    bgClass: 'bg-indigo-500/10',
    borderClass: 'border-indigo-500/35',
  },
  controller: {
    key: 'controller',
    label: 'Controller / Guard',
    shortLabel: 'Controller / Guard',
    hex: '#a855f7',
    tier: 'backend',
    textClass: 'text-purple-400',
    bgClass: 'bg-purple-500/10',
    borderClass: 'border-purple-500/35',
  },
  model: {
    key: 'model',
    label: 'Database Model',
    shortLabel: 'DB Model',
    hex: '#f59e0b',
    tier: 'backend',
    textClass: 'text-amber-400',
    bgClass: 'bg-amber-500/10',
    borderClass: 'border-amber-500/35',
  },
  utility: {
    key: 'utility',
    label: 'Utility / Config',
    shortLabel: 'Utility / Config',
    hex: '#71717a',
    tier: 'shared',
    textClass: 'text-zinc-400',
    bgClass: 'bg-zinc-500/10',
    borderClass: 'border-zinc-500/35',
  },
};

export const ARCH_LAYER_ORDER = ['page', 'state', 'route', 'controller', 'model', 'utility'];

export const OVERSIZED_WARNING = {
  label: 'Oversized Module',
  hex: '#f43f5e',
};

/**
 * Deterministically maps any MERN/MEAN POSIX file path (and optional AST role hints)
 * to one of the 6 unique architecture layer keys (`page`, `state`, `route`, `controller`, `model`, `utility`).
 */
export function classifyNodeLayer(filePath = '', roles = []) {
  const p = String(filePath || '').replace(/\\/g, '/').toLowerCase();
  const base = p.split('/').pop() || '';
  const r = Array.isArray(roles) ? roles.map((item) => String(item).toLowerCase()) : [];

  if (
    /(?:^|\/)(?:models?|schemas?|entities)\//.test(p) ||
    /(?:model|schema)\.(?:js|ts)$/.test(base) ||
    r.includes('model')
  ) {
    return 'model';
  }

  if (
    /(?:^|\/)(?:routes?|routers?|routing)\//.test(p) ||
    /(?:routes?|routing)\.(?:js|ts)$/.test(base) ||
    r.includes('route')
  ) {
    return 'route';
  }

  if (
    /(?:^|\/)(?:controllers?|ctrl|middlewares?|guards?|interceptors?)\//.test(p) ||
    /(?:controller|ctrl|middleware)\.(?:js|ts)$/.test(base) ||
    r.includes('controller') ||
    r.includes('middleware')
  ) {
    return 'controller';
  }

  if (
    /(?:^|\/)(?:redux|slices?|store|context|hooks?|services?)\//.test(p) ||
    /(?:slice|store|service|apislice|context)\.(?:js|jsx|ts|tsx)$/.test(base) ||
    r.includes('service') ||
    r.includes('state')
  ) {
    return 'state';
  }

  if (
    /(?:^|\/)(?:utils?|helpers?|configs?|constants?|seed)\//.test(p) ||
    /^(?:constants?|config|env|seeder|seed|eslint\.config|vite\.config|jest\.config|tailwind\.config|postcss\.config|reportwebvitals|setuptests|index|server|main|app)\.(?:js|mjs|cjs|ts)$/.test(base)
  ) {
    return 'utility';
  }

  if (
    /(?:^|\/)(?:screens?|pages?|views?|components?)\//.test(p) ||
    /\.(?:jsx|tsx)$/.test(base) ||
    /\.component\.(?:js|ts)$/.test(base) ||
    /(?:page|screen|view)\.(?:js|ts)$/.test(base)
  ) {
    return 'page';
  }

  return 'utility';
}

export const SOLO_LEVEL_STYLES = {
  1: {
    level: 1,
    short: 'L1',
    label: 'Pre-structural',
    hex: '#f43f5e',
    pillClass: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    activeClass: 'bg-rose-500/15 text-rose-200 border-rose-500',
    accentClass: 'bg-rose-500',
  },
  2: {
    level: 2,
    short: 'L2',
    label: 'Uni-structural',
    hex: '#f59e0b',
    pillClass: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    activeClass: 'bg-amber-500/15 text-amber-200 border-amber-500',
    accentClass: 'bg-amber-500',
  },
  3: {
    level: 3,
    short: 'L3',
    label: 'Multi-structural',
    hex: '#38bdf8',
    pillClass: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    activeClass: 'bg-sky-500/15 text-sky-200 border-sky-500',
    accentClass: 'bg-sky-400',
  },
  4: {
    level: 4,
    short: 'L4',
    label: 'Relational',
    hex: '#6366f1',
    pillClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
    activeClass: 'bg-indigo-500/15 text-indigo-200 border-indigo-500',
    accentClass: 'bg-indigo-500',
  },
  5: {
    level: 5,
    short: 'L5',
    label: 'Extended Abstract',
    hex: '#10b981',
    pillClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    activeClass: 'bg-emerald-500/15 text-emerald-200 border-emerald-500',
    accentClass: 'bg-emerald-500',
  },
};

export function getSoloLevelStyle(level) {
  return SOLO_LEVEL_STYLES[Number(level)] || SOLO_LEVEL_STYLES[3];
}
