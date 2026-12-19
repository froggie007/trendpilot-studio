import { STRINGS } from '../src/i18n/strings.ts';

const english = STRINGS.en;
let total = 0;

for (const lang of Object.keys(STRINGS).filter((l) => l !== 'en')) {
  const same = Object.keys(english).filter((key) => STRINGS[lang][key] === english[key]);
  const missing = Object.keys(english).filter((key) => !STRINGS[lang][key]);
  console.log(`\n${lang}: ${Object.keys(english).length} phrases, ${missing.length} missing, ${same.length} identical to English`);
  for (const key of missing) console.log(`  MISSING  ${key}`);
  for (const key of same) console.log(`  SAME     ${key}`);
  total += missing.length;
}

process.exit(total > 0 ? 1 : 0);
