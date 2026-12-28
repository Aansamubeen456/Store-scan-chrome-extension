import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { followAppearance } from '../panel/appearance';
import '../panel/panel.css';
import './welcome.css';
import { Welcome } from './Welcome';

const root = document.getElementById('root');
if (!root) throw new Error('The welcome page has no #root element.');

void followAppearance().then(() =>
  createRoot(root).render(
    <StrictMode>
      <Welcome />
    </StrictMode>,
  ),
);
