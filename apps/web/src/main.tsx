import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import '@fontsource-variable/geist/index.css';
import './styles.css';

const root = document.getElementById('root')!;
root.replaceChildren(); // the plain HTML from prerender.tsx, for readers without JavaScript
createRoot(root).render(<StrictMode><App /></StrictMode>);
