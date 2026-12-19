import fs from 'node:fs';
import path from 'node:path';
import {
  BINARY_EXTENSIONS,
  SKIP_DIRS,
  SKIP_FILES,
  findSecrets,
  findTerms,
  parseTerms,
} from './scanLib.mjs';

const root = process.cwd();
const termsArg = process.argv.find((a) => a.startsWith('--terms='));
const terms = parseTerms(termsArg ? termsArg.slice(8) : process.env.FORBIDDEN_TERMS);
const MAX_BYTES = 2 * 1024 * 1024;

const problems = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(full);
      continue;
    }
    if (SKIP_FILES.has(entry.name)) continue;
    if (entry.name === '.env' || (entry.name.startsWith('.env.') && entry.name !== '.env.example')) {
      problems.push(`${rel}: environment file should not be in the project folder`);
      continue;
    }
    if (BINARY_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
    if (fs.statSync(full).size > MAX_BYTES) continue;
    const text = fs.readFileSync(full, 'utf8');
    const isTestFile = rel.split(path.sep)[0] === 'tests';
    if (!isTestFile) {
      for (const name of findSecrets(text)) problems.push(`${rel}: possible secret (${name})`);
    }
    for (const term of findTerms(text, terms)) problems.push(`${rel}: contains "${term}"`);
  }
}

walk(root);

if (terms.length === 0) {
  console.log('No personal terms given. Add --terms="word one,word two" or set FORBIDDEN_TERMS to check for them.');
}

if (problems.length > 0) {
  console.error(`Found ${problems.length} problem(s):`);
  for (const line of problems) console.error(`  ${line}`);
  process.exit(1);
}

console.log('Scan clean: no secrets or listed terms found.');
