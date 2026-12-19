// En premier : reprend les données enregistrées sous l'ancien nom (« jalons-… »).
import './lib/migrateKeys';
// Puis : installe l'espace de l'utilisateur choisi (« Changer de compte »), avant toute lecture.
import './lib/profiles';
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import { StoreProvider } from './store/store.jsx';
import './fonts';
import './index.css';
import './lib/install';

// Mode hors connexion / installation : uniquement quand l'app est servie en HTTPS (ou localhost).
if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    // Style des alertes (vibration, maintien à l'écran) transmis au service worker.
    import('./lib/reminders').then((m) => m.shareNotifPrefs()).catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <StoreProvider>
      <App />
    </StoreProvider>
  </React.StrictMode>
);
