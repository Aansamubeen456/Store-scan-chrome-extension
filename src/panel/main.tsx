import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './panel.css';

const root = document.getElementById('root');
if (!root) throw new Error('The panel page has no #root element.');

createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
