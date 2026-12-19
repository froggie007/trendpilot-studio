const SECRET_PATTERNS = [
  { name: 'Google API key', pattern: /AIza[0-9A-Za-z_-]{35}/ },
  { name: 'Private key block', pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'GitHub token', pattern: /ghp_[A-Za-z0-9]{36}/ },
  { name: 'Secret-style key', pattern: /\bsk-[A-Za-z0-9]{32,}\b/ },
  {
    name: 'Filled-in secret setting',
    pattern: /\b(UPSTASH_REDIS_REST_TOKEN|KV_REST_API_TOKEN|GEMINI_API_KEY|RELAY_SYNC_SECRET|RELAY_SESSION_SECRET)\s*=\s*["']?[A-Za-z0-9_\-./+=]{12,}/,
  },
];

export function findSecrets(text) {
  return SECRET_PATTERNS.filter((rule) => rule.pattern.test(text)).map((rule) => rule.name);
}

export function parseTerms(raw) {
  return String(raw || '')
    .split(',')
    .map((term) => term.trim().toLowerCase())
    .filter((term) => term.length >= 3);
}

export function findTerms(text, terms) {
  const lower = text.toLowerCase();
  return terms.filter((term) => lower.includes(term));
}

export const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.gradle',
  'build',
  '.trendpilot-data',
]);

export const SKIP_FILES = new Set(['bun.lock', 'package-lock.json', 'yarn.lock', '.env.example']);

export const BINARY_EXTENSIONS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.zip', '.apk',
  '.aab', '.jar', '.so', '.keystore', '.jks', '.mp4', '.pdf',
]);
