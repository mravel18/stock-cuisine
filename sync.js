'use strict';
/* Stock commun (Firebase Realtime Database, sans bibliothèque).
   - « miroir » : copie de ce que contient la base.
   - « attente » : changements faits ici et pas encore reçus par la base.
   - Ce que l'appli affiche = miroir + attente. Hors ligne, tout continue de fonctionner. */
const CLE_COMPTE = 'stock-cuisine-compte';
const Foyer = (() => {
  const cle = (CONFIG_FOYER.apiKey || '').trim();
  const base = (CONFIG_FOYER.databaseURL || '').trim().replace(/\/+$/, '');
  const configure = !!cle && /^https:\/\/[\w.-]+$/.test(base);

  // compte : { uid, email, refresh, actif, attente: { chemin: { v, n } } }
  let compte = null, acces = null, miroir = null, source = null;
  let etat = 'arret', detail = '', essais = 0, minuterie, garde, envoi = false, tour = 0, numero = Date.now();
  let touches = new Set();
  try { compte = JSON.parse(localStorage.getItem(CLE_COMPTE)); } catch { /* compte illisible : on se reconnectera */ }

  const memoriser = () => {
    try { if (compte) localStorage.setItem(CLE_COMPTE, JSON.stringify(compte)); } catch { toast('Le téléphone a refusé l\'enregistrement. Libérez de l\'espace.'); }
  };
  const nbAttente = () => compte ? Object.keys(compte.attente).filter(c => c.startsWith('stock/') || c.startsWith('recettes/')).length : 0;
  function dire(e, d = '') { etat = e; detail = d; afficherFoyer(); }

  class Refus extends Error {}
  const MESSAGES = [
    [/API key|API_KEY/i, 'La valeur apiKey de config.js est incorrecte.'],
    [/INVALID_LOGIN|INVALID_PASSWORD|EMAIL_NOT_FOUND|INVALID_EMAIL|MISSING_PASSWORD/, 'Adresse ou mot de passe incorrect.'],
    [/TOO_MANY/, 'Trop d\'essais. Patientez quelques minutes.'],
    [/OPERATION_NOT_ALLOWED|CONFIGURATION_NOT_FOUND|PASSWORD_LOGIN_DISABLED/, 'Dans Firebase, activez la connexion « Adresse e-mail/Mot de passe ».'],
    [/TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN|INVALID_GRANT_TYPE/, 'Reconnectez-vous avec votre mot de passe.']
  ];
  async function appel(url, options) {
    const r = await fetch(url, options);
    const d = await r.json().catch(() => ({}));
    if (r.ok) return d;
    const brut = String(d.error?.message || '');
    if (r.status >= 500) throw new Error(brut);
    throw new Refus(MESSAGES.find(([re]) => re.test(brut))?.[1] || `Firebase a refusé la connexion (${brut || r.status}).`);
  }

  async function jeton(neuf = false) {
    if (!neuf && acces && acces.fin > Date.now() + 120000) return acces.id;
    const d = await appel(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cle)}`, {
      method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: compte.refresh })
    });
    acces = { id: d.id_token, fin: Date.now() + Number(d.expires_in) * 1000 };
    compte.refresh = d.refresh_token;
    memoriser();
    return acces.id;
  }

  async function connecter(email, motDePasse) {
    const d = await appel(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(cle)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: motDePasse, returnSecureToken: true })
    });
    const dejaLie = compte?.uid === d.localId;
    compte = { uid: d.localId, email, refresh: d.refreshToken, actif: true, attente: dejaLie ? compte.attente : {} };
    acces = { id: d.idToken, fin: Date.now() + Number(d.expiresIn) * 1000 };
    // Première liaison : les produits déjà présents ici rejoignent le stock commun.
    if (!dejaLie) noter(differences(vide(), donnees));
    memoriser();
    ouvrir();
  }

  function deconnecter() { fermer(); compte.actif = false; compte.refresh = ''; acces = null; memoriser(); dire('arret'); }

  /* --- Changements locaux --- */
  function noter(changements) {
    if (!compte) return;
    for (const [chemin, v] of Object.entries(changements)) compte.attente[chemin] = { v, n: ++numero };
    memoriser();
    envoyer();
  }

  async function envoyer() {
    if (envoi || !miroir || !compte?.actif) { afficherFoyer(); return; }
    const lot = Object.entries(compte.attente);
    if (!lot.length) { dire('ok'); return; }
    envoi = true; touches = new Set();
    dire('envoi');
    const moi = tour;
    let suite = false;
    try {
      const corps = JSON.stringify(Object.fromEntries(lot.map(([c, o]) => [c, o.v])));
      const patch = async neuf => fetch(`${base}/foyer.json?print=silent&auth=${await jeton(neuf)}`, { method: 'PATCH', body: corps });
      let r = await patch(false);
      if (r.status === 401) r = await patch(true);
      if (r.status === 401 || r.status === 403) throw new Refus('La base refuse l\'accès. Vérifiez l\'identifiant dans l\'onglet Règles de Firebase.');
      if (!r.ok) throw new Error('envoi ' + r.status);
      for (const [c, o] of lot) {
        // Si la base nous a déjà renvoyé ce chemin, sa version est la plus récente.
        if (miroir && !touches.has(c)) poser(c, o.v);
        if (compte.attente[c]?.n === o.n) delete compte.attente[c];
      }
      memoriser();
      suite = true;
    } catch (e) {
      if (moi === tour) echec(e);
    } finally { envoi = false; }
    if (suite) { appliquer(); envoyer(); }
  }

  /* --- Changements venus de la base --- */
  function poser(chemin, v) {
    const cles = chemin.split('/').filter(Boolean);
    if (!cles.length) { miroir = v && typeof v === 'object' ? v : {}; return; }
    let o = miroir;
    for (const k of cles.slice(0, -1)) { if (!o[k] || typeof o[k] !== 'object') o[k] = {}; o = o[k]; }
    const fin = cles[cles.length - 1];
    if (v === null) delete o[fin]; else o[fin] = v;
  }

  function appliquer() {
    if (!miroir) return;
    const tout = structuredClone(miroir);
    for (const [chemin, { v }] of Object.entries(compte.attente)) {
      const [famille, id] = chemin.split('/');
      tout[famille] ??= {};
      if (v === null) delete tout[famille][id]; else tout[famille][id] = v;
    }
    remplacerPartage(tout);
  }

  function recevoir(e, parMorceaux) {
    let m;
    try { m = JSON.parse(e.data); } catch { return; }
    if (!m) return;
    const poses = parMorceaux ? Object.entries(m.data || {}).map(([k, v]) => [`${m.path}/${k}`, v]) : [[m.path, m.data]];
    if (!miroir) { if (m.path !== '/' || parMorceaux) return; miroir = {}; }
    for (const [c, v] of poses) {
      poser(c, v);
      const cles = c.split('/').filter(Boolean);
      if (cles.length >= 2) touches.add(cles.slice(0, 2).join('/'));
      else for (const a of Object.keys(compte.attente)) touches.add(a);
    }
    essais = 0;
    appliquer();
    envoyer();
  }

  /* --- Liaison en direct --- */
  function fermer() {
    tour++;
    clearTimeout(minuterie); clearTimeout(garde);
    source?.close(); source = null; miroir = null;
  }

  function echec(e) {
    fermer();
    if (e instanceof Refus) { dire('refus', e.message); return; }
    dire('hors-ligne');
    minuterie = setTimeout(ouvrir, Math.min(60000, 2000 * 2 ** essais++));
  }

  async function ouvrir() {
    if (!configure || !compte?.actif || document.hidden) return;
    fermer();
    const moi = tour;
    dire('connexion');
    try {
      let id = await jeton();
      if (moi !== tour) return;
      // EventSource n'indique pas la cause d'un refus : on la demande d'abord.
      const sonder = () => fetch(`${base}/foyer.json?shallow=true&auth=${id}`);
      let r = await sonder();
      if (r.status === 401) { id = await jeton(true); r = await sonder(); }
      if (moi !== tour) return;
      if (r.status === 401 || r.status === 403) throw new Refus('La base refuse l\'accès. Vérifiez l\'identifiant dans l\'onglet Règles de Firebase.');
      if (r.status === 404) throw new Refus('La valeur databaseURL de config.js est incorrecte.');
      if (!r.ok) throw new Error('base ' + r.status);
      const s = source = new EventSource(`${base}/foyer.json?auth=${id}`);
      const vivant = () => { clearTimeout(garde); garde = setTimeout(() => { if (moi === tour) ouvrir(); }, 80000); };
      const ecoute = (nom, f) => s.addEventListener(nom, e => { if (moi === tour) { vivant(); f(e); } });
      vivant();
      ecoute('put', e => recevoir(e, false));
      ecoute('patch', e => recevoir(e, true));
      ecoute('keep-alive', () => {});
      ecoute('auth_revoked', () => { acces = null; ouvrir(); });
      ecoute('cancel', () => echec(new Error('cancel')));
      s.onerror = () => { if (moi === tour) echec(new Error('flux')); };
    } catch (e) {
      if (moi === tour) echec(e);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { essais = 0; ouvrir(); }
    else if (!envoi) fermer();
  });
  addEventListener('online', () => { essais = 0; ouvrir(); });

  return {
    configure, connecter, deconnecter, noter, ouvrir, nbAttente,
    lire: (famille, id) => miroir?.[famille]?.[id],
    get lie() { return !!compte?.actif; }, get email() { return compte?.email || ''; },
    get etat() { return etat; }, get detail() { return detail; }
  };
})();
