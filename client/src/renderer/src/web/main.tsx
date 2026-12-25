// Watch-only page the built-in host serves to browsers (/assistir#<key>).
// No Electron here: window.sharelite does not exist.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { WebApp } from './WebApp';
import '../styles.css';
import './web.css';

// Another link pasted in the same tab only changes the "#...": start over.
window.addEventListener('hashchange', () => window.location.reload());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WebApp viewerKey={window.location.hash.slice(1)} />
  </StrictMode>,
);
