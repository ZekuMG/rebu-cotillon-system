import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import './styles.css';
class ErrorBoundary extends React.Component {
  state = { error: null };
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) return <main className="login-page"><h1>No pudimos abrir esta pantalla.</h1><p className="notice">Los cambios que ya guardaste siguen en este celular.</p><button className="button primary" onClick={() => window.location.reload()}>Volver a abrir Rebu Compras</button></main>;
    return this.props.children;
  }
}
createRoot(document.getElementById('root')).render(<React.StrictMode><ErrorBoundary><App /></ErrorBoundary></React.StrictMode>);
window.addEventListener('load', () => navigator.serviceWorker?.register('./sw.js').catch(() => {}));
