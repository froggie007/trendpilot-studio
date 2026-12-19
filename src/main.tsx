import {Capacitor} from '@capacitor/core';
import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import './index.css';

const publicMatch =
  typeof window !== 'undefined'
    ? window.location.pathname.match(/^\/l\/([a-z0-9-]+)\/?$/i)
    : null;

if (!publicMatch && !Capacitor.isNativePlatform()) {
  registerSW({immediate: true});
}

const root = createRoot(document.getElementById('root')!);

if (publicMatch) {
  const slug = publicMatch[1];
  import('./components/PublicLeadPage.tsx').then(({PublicLeadPage}) => {
    root.render(<PublicLeadPage slug={slug} />);
  });
} else {
  import('./App.tsx').then(({default: App}) => {
    root.render(<App />);
  });
}
