# Notes de frais

Appli de remboursement des frais d'une compagnie de théâtre (Suisse), tenue par une seule personne (le ou la trésorier·e).

## Installer

1. Installer [Node.js](https://nodejs.org) (version LTS).
2. Récupérer le code : `git clone` de ce dépôt, ou « Code → Download ZIP » sur GitHub puis extraire.
3. Double-cliquer sur **« Lancer Notes de frais.bat »** (la première fois, l'installation prend une minute).

Mise à jour : `git pull`, puis relancer le .bat. Chaque ordinateur a ses propres données : rien n'est partagé.

Le dossier [`exemple/`](exemple/) montre le résultat avec des données fictives (captures d'écran, dossier rangé,
dossier pour le comptable) et contient de faux justificatifs pour essayer.

## Confidentialité

Les données sont sensibles (IBAN, adresses, dépenses) : **tout reste sur l'ordinateur**. Rien n'est hébergé ni envoyé en ligne.

- Lecture des justificatifs (OCR, PDF), registres, relevés, fichier de paiement, sauvegardes : tout est fait sur place.
- Le petit serveur local n'est accessible que depuis cet ordinateur (pas depuis le réseau).
- Seule connexion : le téléchargement de la **liste publique** des taux de change BCE de l'année (frankfurter.dev).
  Le taux de chaque facture est ensuite cherché sur l'ordinateur : ni montant, ni nom, ni fournisseur, ni date de dépense
  ne sont envoyés. Cette connexion se coupe dans Réglages → Taux de change.
- Sauvegardes et dossier pour le comptable : sur clé USB ou disque externe, **pas sur un cloud ni par e-mail**.

## Le circuit

1. **Boîte de réception** : glisser les factures et tickets (PDF, JPEG, PNG). L'appli lit le fournisseur, la date,
   le montant, la devise et propose la catégorie (**Frais de production** ou **Autres frais**).
   Seuls les champs douteux sont en jaune ; les fiches sans doute se valident d'un clic.
2. **Validation** : chaque dépense reçoit un **numéro de pièce** (`2026-001`, `2026-002`…) et son fichier est rangé.
3. **Remboursements** : un relevé PDF par membre (`NF-2026-001`), puis un **fichier de paiement pour l'e-banking**
   (format suisse pain.001) : tous les virements partent en une fois. On marque ensuite les relevés « remboursés ».
4. **Comptabilité** : par année, contrôles avant clôture et **dossier pour le comptable** (.zip).

## Le dossier du PC

```
2026/
  À rembourser/<Projet>/<Membre>/2026-014_2026-03-14_Autres-frais_CFF_42.50CHF.pdf
  Remboursé/<Projet>/<Membre>/…        déplacés quand le relevé est payé
  Relevés/NF-2026-001_Marie-Dupont.pdf
  Paiements/Paiement 2026-11-26 ….xml  fichiers envoyés à l'e-banking
  Registre 2026.xlsx                   tenu à jour automatiquement
_Sauvegardes/Sauvegarde 2026-11-25.zip  automatique, 5 derniers jours
```

Tout se retrouve sans l'appli : ce qui reste à payer, à qui, et la preuve de chaque remboursement.

## Pour le comptable

Comptabilité → « Télécharger le dossier 2026 pour le comptable » :

- `Registre 2026.xlsx` : Informations (conventions), Pièces (une ligne par justificatif), Récapitulatif
  (par catégorie, projet, membre, avec des formules liées aux pièces), Relevés (virements : IBAN, date, référence),
  Contrôles ;
- `Pièces/` : les justificatifs nommés par numéro de pièce ;
- `Relevés/` : les relevés signables ;
- `Lisez-moi.txt`.

Les contrôles signalent ce qu'il faut régler avant l'envoi : justificatifs non validés, relevés non payés,
doublons possibles, totaux de relevé qui ne correspondent plus, numéros de pièce supprimés…

## Réglages utiles

- **IBAN de la compagnie** : nécessaire pour le fichier de paiement.
- **Taux de change** : taux officiel BCE du jour de la facture (par défaut), ou BCE + une marge en % ;
  la connexion pour télécharger les taux peut être coupée.
- **TVA** : masquée par défaut (la compagnie ne la récupère pas) ; une case l'active partout.

## Utilisation au quotidien

- Lancer **« Lancer Notes de frais.bat »** : l'appli s'ouvre dans Edge (ou Chrome). Elle n'est reconstruite
  que si le code a changé ; le serveur local tourne sans fenêtre.
- Au premier lancement : Réglages → compagnie (avec IBAN), membres (avec IBAN), projets, **choix du dossier**.
- À l'ouverture, le navigateur peut demander de **réautoriser l'accès au dossier** (un clic sur le bandeau).
- Les sauvegardes sont automatiques dans le dossier ; en copier une de temps en temps sur une clé USB ou un disque externe.

## Développement

```bash
npm install        # copie aussi les fichiers OCR et pdf.js dans public/
npm run dev        # http://localhost:5173
npm test           # tests unitaires (extraction, IBAN, pain.001, zip, Excel, catégories…)
npm run e2e        # test complet hors ligne dans Chromium (Playwright)
npm run parcours   # trajet complet d'un utilisateur ; résultat dans parcours/ (dossier, captures, exports)
npm run paquet     # livraison/Notes de frais.zip : appli prête à envoyer (sans Node, sans données)
npm run verifier-paquet  # l'extrait et le teste comme la personne qui le reçoit
npm run build      # version de production dans dist/
```

Structure : `src/lib/` (extraction, OCR, rangement, PDF, compta, paiement, sauvegarde, migrations),
`src/pages/` (écrans), `src/db.ts` (base IndexedDB via Dexie).
Les mises à jour de données (`src/lib/migrations.ts`) s'exécutent une fois, avant l'affichage.
