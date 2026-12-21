/// <reference types="vite/client" />
import React from 'react';
import {createRoot} from 'react-dom/client';
import ReorderPlanner from '../components/retail/reorder-planner';
import '../app/globals.css';
import '../app/workspace-theme.css';
import {initializeTheme} from '../components/retail/theme-control';
initializeTheme();
const root = createRoot(document.getElementById('root')!);
const isReorderPlanner = ['/reorder', '/reorder/'].includes(window.location.pathname);
if (isReorderPlanner) {
  root.render(<ReorderPlanner/>);
} else {
  import('../app/page').then(({default: App}) => root.render(<App/>));
}
