import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { actualiserTaux } from './lib/change';
import { reprendreFile } from './lib/depenses';
import { migrer } from './lib/migrations';
import { demarrerTaches, travaillerMaintenant } from './lib/taches';
import './styles.css';

// Demande au navigateur de ne pas effacer les données (justificatifs) en cas de manque de place.
void navigator.storage?.persist?.();

async function demarrer() {
  // Mises à jour des données AVANT l'affichage : rien ne doit lire des données à moitié converties.
  try {
    await migrer();
  } catch (e) {
    console.error('Mise à jour des données impossible', e);
  }
  // Reprend la lecture des justificatifs interrompue (fermeture de l'appli pendant l'analyse).
  void reprendreFile();
  // Taux de change officiels à jour dès qu'internet est disponible.
  void actualiserTaux();
  window.addEventListener('online', () => void actualiserTaux());
  // Dossier du PC : rangement, relevés, registres, sauvegarde automatique.
  demarrerTaches();
  void travaillerMaintenant(true);

  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void demarrer();
