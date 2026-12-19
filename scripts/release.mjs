import { spawnSync } from 'node:child_process';

const webOnly = process.argv.includes('--web-only');
const steps = [
  { label: 'Tests and type check', cmd: 'npm run check' },
  { label: 'Leftover and secret scan', cmd: 'npm run scan' },
  { label: 'Production build', cmd: 'npm run build' },
];

if (!webOnly) {
  if (!process.env.VITE_API_BASE_URL) {
    console.error(
      'VITE_API_BASE_URL is not set. The Android app needs the address of your deployed web app.\n' +
        'Example: VITE_API_BASE_URL=https://your-app.example npm run release\n' +
        'For a web-only check, run: npm run release -- --web-only'
    );
    process.exit(1);
  }
  steps.push({ label: 'Copy build into the Android project', cmd: 'npx cap sync android' });
}

for (const step of steps) {
  console.log(`\n=== ${step.label} ===`);
  const result = spawnSync(step.cmd, { shell: true, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error(`\nStopped: "${step.label}" failed. Fix it and run the release again.`);
    process.exit(result.status || 1);
  }
}

console.log('\nAll steps passed.');
if (!webOnly) {
  console.log(
    'Next: open the android folder in Android Studio, then Build > Generate Signed Bundle / APK > Android App Bundle.'
  );
}
