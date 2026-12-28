import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { followAppearance } from './appearance';
import './panel.css';

const root = document.getElementById('root');
if (!root) throw new Error('The panel page has no #root element.');

void followAppearance().then(() =>
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
