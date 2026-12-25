import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/nunito';
import '@fontsource-variable/fraunces';
import './styles.css';
import App from './App';
import { resolveTheme } from '../shared/themes.mjs';
import { applyTheme, prefersDarkScheme, readCachedTheme } from './lib/theme';

// Apply the last saved theme before the first paint so dark mode does not flash light.
applyTheme(resolveTheme(readCachedTheme(), prefersDarkScheme()));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
