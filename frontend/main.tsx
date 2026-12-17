import React from 'react';
import {createRoot} from 'react-dom/client';
import App from '../app/page';
import ReorderPlanner from '../components/retail/reorder-planner';
import '../app/globals.css';
import {initializeTheme} from '../components/retail/theme-control';
initializeTheme();
const isReorderPlanner = ['/reorder', '/reorder/'].includes(window.location.pathname);
createRoot(document.getElementById('root')!).render(isReorderPlanner ? <ReorderPlanner/> : <App/>);
