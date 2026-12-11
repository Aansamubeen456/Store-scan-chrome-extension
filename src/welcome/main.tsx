import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../panel/panel.css';
import './welcome.css';
import { Welcome } from './Welcome';

const root = document.getElementById('root');
if (!root) throw new Error('The welcome page has no #root element.');

createRoot(root).render(
  <StrictMode>
    <Welcome />
  </StrictMode>,
);
