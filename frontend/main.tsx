/// <reference types="vite/client" />
import React from 'react';
import {createRoot} from 'react-dom/client';
import ReorderPlanner from '../components/retail/reorder-planner';
import '../app/globals.css';
import {initializeTheme} from '../components/retail/theme-control';
initializeTheme();
const root = createRoot(document.getElementById('root')!);
const preview = import.meta.env.MODE === 'reorder-preview';
const isReorderPlanner = ['/reorder', '/reorder/'].includes(window.location.pathname);
if (preview || isReorderPlanner) {
  root.render(<ReorderPlanner preview={preview}/>);
} else {
  import('../app/page').then(({default: App}) => root.render(<App/>));
}
