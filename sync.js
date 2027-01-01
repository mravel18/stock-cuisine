'use strict';
/* Comptes, foyers et partage (Firebase, sans bibliothèque).
   Chaque foyer a son propre espace ; seuls ses membres peuvent le lire ou le modifier.
   - « miroir » : copie de ce que contient la base pour ce foyer.
   - « attente » : changements faits ici et pas encore reçus par la base.
   - Ce que l'appli affiche = miroir + attente. Hors ligne, tout continue de fonctionner. */
const CLE_COMPTE = 'stock-cuisine-compte';
const Foyer = (() => {
  const cle = (CONFIG_FOYER.apiKey || '').trim();
  const base = (CONFIG_FOYER.databaseURL || '').trim().replace(/\/+$/, '');
  const configure = !!cle && /^https:\/\/[\w.-]+$/.test(base);
  const DUREE_INVITATION = 47 * 3600e3;
  const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sans 0/O ni 1/I/L

  // compte : { uid, email, nom, refresh, foyer, semer, clePush, attente: { chemin: { v, n } } }
  let compte = null, acces = null, miroir = null, source = null, recherche = null;
  let etat = 'arret', detail = '', essais = 0, minuterie, garde, envoi = false, tour = 0, numero = Date.now();
  let touches = new Set();
  try { compte = JSON.parse(localStorage.getItem(CLE_COMPTE)); } catch { /* compte illisible : on se reconnectera */ }
  if (compte && !compte.uid) compte = null;
  // Compte d'avant les foyers : ses données locales formeront son foyer.
  if (compte && !compte.foyer && compte.semer === undefined) compte.semer = true;
  if (compte) { compte.attente ??= {}; compte.nom ||= prenom(compte.email); }

  function prenom(email) { return String(email || '').split('@')[0].slice(0, 40) || 'Membre'; }
  const memoriser = () => {
    try { if (compte) localStorage.setItem(CLE_COMPTE, JSON.stringify(compte)); else localStorage.removeItem(CLE_COMPTE); }
    catch { toast('Le téléphone a refusé l\'enregistrement. Libérez de l\'espace.'); }
  };
  const nbAttente = () => compte ? Object.keys(compte.attente).filter(c => c.startsWith('stock/') || c.startsWith('recettes/')).length : 0;
  function dire(e, d = '') { etat = e; detail = d; afficherFoyer(); }

  /* --- Requêtes --- */
  class Refus extends Error {}
  const MESSAGES = [
    [/API key|API_KEY/i, 'La valeur apiKey de config.js est incorrecte.'],
    [/EMAIL_EXISTS/, 'Un compte existe déjà avec cette adresse. Connectez-vous.'],
    [/WEAK_PASSWORD/, 'Choisissez un mot de passe d\'au moins 8 caractères.'],
    [/INVALID_EMAIL|MISSING_EMAIL/, 'Cette adresse e-mail n\'est pas valide.'],
    [/INVALID_LOGIN|INVALID_PASSWORD|EMAIL_NOT_FOUND|MISSING_PASSWORD/, 'Adresse ou mot de passe incorrect.'],
    [/TOO_MANY|QUOTA/, 'Trop d\'essais. Patientez quelques minutes.'],
    [/ADMIN_ONLY_OPERATION/, 'La création de compte est désactivée dans Firebase.'],
    [/OPERATION_NOT_ALLOWED|CONFIGURATION_NOT_FOUND|PASSWORD_LOGIN_DISABLED/, 'Dans Firebase, activez la connexion « Adresse e-mail/Mot de passe ».'],
    [/TOKEN_EXPIRED|USER_DISABLED|USER_NOT_FOUND|INVALID_REFRESH_TOKEN|INVALID_GRANT_TYPE/, 'Reconnectez-vous avec votre mot de passe.']
  ];
  async function appel(url, options) {
    const r = await fetch(url, options);
    const d = await r.json().catch(() => ({}));
    if (r.ok) return d;
    const brut = String(d.error?.message || '');
    if (r.status >= 500) throw new Error(brut);
    throw new Refus(MESSAGES.find(([re]) => re.test(brut))?.[1] || `Firebase a refusé la demande (${brut || r.status}).`);
  }
  const identite = (action, corps) => appel(`https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${encodeURIComponent(cle)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps)
  });

  async function jeton(neuf = false) {
    if (!neuf && acces && acces.fin > Date.now() + 120000) return acces.id;
    const pour = compte;
    const d = await appel(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(cle)}`, {
      method: 'POST', body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: pour.refresh })
    });
    if (pour !== compte) throw new Error('compte changé');
    acces = { id: d.id_token, fin: Date.now() + Number(d.expires_in) * 1000 };
    compte.refresh = d.refresh_token;
    memoriser();
    return acces.id;
  }

  // Lit ou modifie la base ; un accès refusé est retenté une fois avec un jeton neuf.
  async function demander(chemin, corps, parametres = '') {
    for (const neuf of [false, true]) {
      const r = await fetch(`${base}/${chemin}.json?${parametres}auth=${await jeton(neuf)}`,
        corps === undefined ? {} : { method: 'PATCH', body: JSON.stringify(corps) });
      if (r.ok) return r.status === 204 ? null : r.json();
      if (r.status === 404) throw new Refus('La valeur databaseURL de config.js est incorrecte.');
      if (r.status !== 401 && r.status !== 403) throw new Error('base ' + r.status);
    }
    const e = new Refus('La base refuse l\'accès.');
    e.interdit = true;
    throw e;
  }
  const modifierBase = corps => demander('', corps, 'print=silent&');

  /* --- Compte --- */
  function accueillir(d, email, nom) {
    const meme = compte?.uid === d.localId;
    if (compte && !meme) viderPartage(); // un autre compte ne doit pas hériter de ces données
    const semer = meme ? !!compte.semer : !compte;
    fermer();
    compte = {
      uid: d.localId, email, nom: (nom || (meme && compte.nom) || prenom(email)).slice(0, 40), refresh: d.refreshToken,
      foyer: meme ? compte.foyer : null, attente: meme ? compte.attente : {}, semer, clePush: meme ? compte.clePush : null
    };
    acces = { id: d.idToken, fin: Date.now() + Number(d.expiresIn) * 1000 };
    memoriser();
    ouvrir();
  }
  async function connexion(email, password) {
    accueillir(await identite('signInWithPassword', { email, password, returnSecureToken: true }), email);
  }
  async function inscription(email, password, nom) {
    if (password.length < 8) throw new Refus('Choisissez un mot de passe d\'au moins 8 caractères.');
    accueillir(await identite('signUp', { email, password, returnSecureToken: true }), email, nom);
  }
  const motDePasseOublie = email => identite('sendOobCode', { requestType: 'PASSWORD_RESET', email });

  function oublierCompte() {
    fermer(); compte = null; acces = null; memoriser();
    viderPartage(); dire('arret');
  }
  async function deconnecter() {
    if (compte.foyer && miroir) await demander(`foyers/${compte.foyer}`, { ['abonnes/' + Notifs.id]: null }, 'print=silent&').catch(() => {});
    oublierCompte();
  }
  async function supprimerCompte(password) {
    const d = await identite('signInWithPassword', { email: compte.email, password, returnSecureToken: true });
    if (d.localId !== compte.uid) throw new Refus('Adresse ou mot de passe incorrect.');
    acces = { id: d.idToken, fin: Date.now() + Number(d.expiresIn) * 1000 };
    if (compte.foyer && !exclu()) { exigerAJour(); await modifierBase({ ...depart(), [`utilisateurs/${compte.uid}`]: null }); }
    else await modifierBase({ [`utilisateurs/${compte.uid}`]: null });
    await identite('delete', { idToken: d.idToken });
    oublierCompte();
  }

  /* --- Foyer --- */
  const membres = () => Object.entries(miroir?.membres || {}).map(([uid, m]) => ({ uid, nom: String(m?.nom || 'Membre').slice(0, 40), depuis: Number(m?.depuis) || 0 }))
    .sort((a, b) => a.depuis - b.depuis);
  const seul = () => !!miroir && membres().every(m => m.uid === compte.uid);
  const exclu = () => etat === 'exclu';
  function exigerAJour() {
    if (etat !== 'ok' || !miroir || Object.keys(compte.attente).length) throw new Refus('Attendez que l\'appli soit connectée et à jour, puis réessayez.');
  }

  // Ce qu'il faut effacer en partant : tout si on est seul, sinon seulement sa place.
  function depart() {
    const f = `foyers/${compte.foyer}/`, r = { [`${f}membres/${compte.uid}`]: null };
    if (seul()) for (const x of ['stock', 'recettes', 'memoire', 'abonnes']) r[f + x] = null;
    else r[`${f}abonnes/${Notifs.id}`] = null;
    return r;
  }

  async function entrer(foyer, { code, partir, copier }) {
    const moi = { nom: compte.nom, depuis: Date.now() };
    if (code) moi.code = code;
    await modifierBase({
      ...(partir ? depart() : {}), [`foyers/${foyer}/membres/${compte.uid}`]: moi, [`utilisateurs/${compte.uid}/foyer`]: foyer
    });
    fermer();
    compte.foyer = foyer; compte.semer = false; compte.attente = {};
    if (copier) ajouterAttente(differences(vide(), donnees));
    memoriser();
  }

  async function trouverFoyer() {
    const u = await demander(`utilisateurs/${compte.uid}`);
    if (!u?.foyer) { await entrer(crypto.randomUUID(), { copier: true }); return; }
    compte.foyer = u.foyer;
    compte.attente = {};
    if (compte.semer) ajouterAttente(differences(vide(), donnees));
    compte.semer = false;
    memoriser();
  }

  async function inviter() {
    if (!miroir) throw new Refus('Il faut être connecté à internet pour inviter.');
    let code = '';
    while (code.length < 10) for (const o of crypto.getRandomValues(new Uint8Array(16))) if (o < 248 && code.length < 10) code += ALPHABET[o % 31];
    await modifierBase({ [`invitations/${code}`]: { foyer: compte.foyer, expire: Date.now() + DUREE_INVITATION } });
    return code;
  }

  const lireCode = saisi => String(saisi).toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Première étape : vérifier le code, sans rien changer.
  async function verifierCode(saisi) {
    const code = lireCode(saisi);
    if (code.length !== 10) throw new Refus('Le code comporte 10 caractères.');
    if (!exclu()) exigerAJour();
    const i = await demander(`invitations/${code}`);
    if (!i || i.expire < Date.now()) throw new Refus('Ce code est inconnu, déjà utilisé ou expiré.');
    if (i.foyer === compte.foyer && !exclu()) throw new Refus('Vous faites déjà partie de ce foyer.');
    return { code, foyer: i.foyer };
  }
  async function rejoindre({ code, foyer }) {
    if (!exclu()) exigerAJour();
    await entrer(foyer, { code, partir: !exclu(), copier: exclu() ? false : seul() });
    await modifierBase({ [`invitations/${code}`]: null }).catch(() => {}); // un code ne sert qu'une fois
    ouvrir();
  }
  async function quitter() {
    if (!exclu()) exigerAJour();
    await entrer(crypto.randomUUID(), { partir: !exclu(), copier: true });
    ouvrir();
  }
  const retirer = uid => demander(`foyers/${compte.foyer}`, { ['membres/' + uid]: null }, 'print=silent&');

  /* --- Changements locaux --- */
  function ajouterAttente(changements) {
    for (const [chemin, v] of Object.entries(changements)) compte.attente[chemin] = { v, n: ++numero };
  }
  function noter(changements) {
    if (!compte) return;
    ajouterAttente(changements);
    memoriser();
    envoyer();
  }

  async function envoyer() {
    if (envoi || !miroir || !compte) { afficherFoyer(); return; }
    const lot = Object.entries(compte.attente);
    if (!lot.length) { dire('ok'); return; }
    envoi = true; touches = new Set();
    dire('envoi');
    const moi = tour, pour = compte;
    let suite = false;
    try {
      await demander(`foyers/${compte.foyer}`, Object.fromEntries(lot.map(([c, o]) => [c, o.v])), 'print=silent&');
      for (const [c, o] of lot) {
        // Si la base nous a déjà renvoyé ce chemin, sa version est la plus récente.
        if (miroir && moi === tour && !touches.has(c)) poser(c, o.v);
        if (pour.attente[c]?.n === o.n) delete pour.attente[c];
      }
      if (pour === compte) memoriser();
      suite = moi === tour;
    } catch (e) {
      if (moi === tour) echec(e);
    } finally { envoi = false; }
    if (suite) { appliquer(); envoyer(); } else if (miroir) envoyer();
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
    if (!miroir) {
      // Un foyer a toujours au moins un membre : sans cela, la réponse n'est pas fiable.
      if (m.path !== '/' || parMorceaux || !m.data?.membres?.[compte.uid]) return;
      miroir = {};
    }
    for (const [c, v] of poses) {
      poser(c, v);
      const cles = c.split('/').filter(Boolean);
      if (cles.length >= 2) touches.add(cles.slice(0, 2).join('/'));
      else for (const a of Object.keys(compte.attente)) touches.add(a);
    }
    essais = 0;
    if (!miroir.membres?.[compte.uid]) { ouvrir(); return; } // retiré, ou parti depuis un autre appareil : la réouverture tranche
    appliquer();
    envoyer();
  }

  /* --- Liaison en direct --- */
  function fermer() {
    tour++;
    clearTimeout(minuterie); clearTimeout(garde);
    source?.close(); source = null; miroir = null;
  }
  function exclure() { fermer(); dire('exclu'); }

  function echec(e) {
    fermer();
    if (e instanceof Refus) {
      dire('refus', e.interdit ? 'La base refuse l\'accès. Fermez et rouvrez l\'appli ; si cela continue, prévenez la personne qui la gère.' : e.message);
      return;
    }
    dire('hors-ligne');
    minuterie = setTimeout(ouvrir, Math.min(60000, 2000 * 2 ** essais++));
  }

  async function ouvrir() {
    if (!configure || !compte || document.hidden) return;
    fermer();
    const moi = tour;
    dire('connexion');
    try {
      if (!compte.foyer) {
        recherche ??= trouverFoyer().finally(() => { recherche = null; });
        await recherche;
        if (moi !== tour) { if (!source && compte) ouvrir(); return; } // « entrer » a fermé la liaison
      }
      // EventSource n'indique pas la cause d'un refus : on la demande d'abord.
      try { await demander(`foyers/${compte.foyer}`, undefined, 'shallow=true&'); }
      catch (e) {
        if (!e.interdit || moi !== tour) throw e;
        // Foyer changé depuis un autre appareil du même compte, ou accès retiré.
        const u = await demander(`utilisateurs/${compte.uid}`);
        if (moi !== tour) return;
        if (!u?.foyer || u.foyer === compte.foyer) { exclure(); return; }
        compte.foyer = u.foyer; compte.attente = {}; memoriser();
        await demander(`foyers/${compte.foyer}`, undefined, 'shallow=true&').catch(x => { if (x.interdit) x.exclu = true; throw x; });
      }
      compte.clePush = await demander('cles/push').catch(() => null) || compte.clePush;
      const id = await jeton();
      if (moi !== tour) return;
      const s = source = new EventSource(`${base}/foyers/${compte.foyer}.json?auth=${id}`);
      const vivant = () => { clearTimeout(garde); garde = setTimeout(() => { if (moi === tour) ouvrir(); }, 80000); };
      const ecoute = (nom, f) => s.addEventListener(nom, e => { if (moi === tour) { vivant(); f(e); } });
      vivant();
      ecoute('put', e => recevoir(e, false));
      ecoute('patch', e => recevoir(e, true));
      ecoute('keep-alive', () => {});
      ecoute('auth_revoked', () => { acces = null; ouvrir(); });
      ecoute('cancel', () => ouvrir()); // accès retiré : la réouverture dira pourquoi
      s.onerror = () => { if (moi === tour) echec(new Error('flux')); };
    } catch (e) {
      if (moi !== tour) return;
      if (e.exclu) exclure(); else echec(e);
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { essais = 0; ouvrir(); }
    else if (!envoi && !recherche) fermer();
  });
  addEventListener('online', () => { essais = 0; ouvrir(); });

  return {
    configure, connexion, inscription, motDePasseOublie, deconnecter, supprimerCompte, inviter, verifierCode, rejoindre, quitter, retirer,
    noter, ouvrir, nbAttente, membres, seul,
    lire: (famille, id) => miroir?.[famille]?.[id],
    get lie() { return !!compte; }, get email() { return compte?.email || ''; }, get uid() { return compte?.uid || ''; },
    get id() { return compte?.foyer || ''; }, get clePush() { return compte?.clePush || ''; },
    get etat() { return etat; }, get detail() { return detail; }
  };
})();
