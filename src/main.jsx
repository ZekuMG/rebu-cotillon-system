import React from 'react';
import ReactDOM from 'react-dom/client';
import DebugAppShell from './components/DebugAppShell.jsx';
import './index.css';
import './components/history/historyWorkspace.css';
import './components/forms/compactForms.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <DebugAppShell />
  </React.StrictMode>,
);
