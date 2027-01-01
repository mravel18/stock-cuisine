'use strict';

/* ---------- Petits outils ---------- */
const $ = id => document.getElementById(id);
const CLE = 'stock-cuisine';
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const aujourdhui = () => iso(new Date());
const jourUTC = s => { const [a, m, j] = s.split('-').map(Number); return Date.UTC(a, m - 1, j); };
const joursRestants = s => Math.round((jourUTC(s) - jourUTC(aujourdhui())) / 864e5);
const dateValide = s => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) && new Date(jourUTC(s)).toISOString().slice(0, 10) === s;
const nouvelId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const normaliser = s => String(s).toLowerCase().replace(/œ/g, 'oe').replace(/’/g, "'")
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

function dateLisible(s) {
  const options = { day: 'numeric', month: 'short', timeZone: 'UTC' };
  if (s.slice(0, 4) !== aujourdhui().slice(0, 4)) options.year = 'numeric';
  return new Date(jourUTC(s)).toLocaleDateString('fr-FR', options);
}

function el(balise, props = {}, ...enfants) {
  const n = document.createElement(balise);
  for (const [k, v] of Object.entries(props)) {
    if (k in n) n[k] = v; else n.setAttribute(k, v);
  }
  n.append(...enfants.filter(Boolean));
  return n;
}

/* ---------- Données (sur le téléphone uniquement) ---------- */
const vide = () => ({ version: 1, stock: [], memoire: {}, recettes: [], reglages: { seuil: 5, sauvegarde: null } });
let donnees = vide();

const texte = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const imageSure = v => typeof v === 'string' && /^https:\/\/images\.openfoodfacts\.org\//.test(v) ? v : '';
const typeSur = v => v === 'DDM' ? 'DDM' : 'DLC';

// Vérifie tout ce qui vient du stockage ou d'un fichier importé.
function nettoyer(brut) {
  if (!brut || typeof brut !== 'object' || !Array.isArray(brut.stock)) throw new Error('format');
  const d = vide();
  const ids = new Set();
  for (const p of brut.stock) {
    if (!p || !texte(p.nom, 120) || !dateValide(p.date)) continue;
    let id = /^[\w-]{1,40}$/.test(p.id) ? p.id : nouvelId();
    if (ids.has(id)) id = nouvelId();
    ids.add(id);
    d.stock.push({
      id, code: /^\d{8,14}$/.test(p.code) ? p.code : '',
      nom: texte(p.nom, 120), marque: texte(p.marque, 80), contenance: texte(p.contenance, 40), image: imageSure(p.image),
      type: typeSur(p.type), date: p.date, ingredient: texte(p.ingredient, 60),
      qte: Math.min(99, Math.max(1, Math.round(Number(p.qte)) || 1))
    });
  }
  for (const [code, m] of Object.entries(brut.memoire || {})) {
    if (!/^\d{8,14}$/.test(code) || !m || !texte(m.nom, 120)) continue;
    d.memoire[code] = {
      nom: texte(m.nom, 120), marque: texte(m.marque, 80), contenance: texte(m.contenance, 40),
      image: imageSure(m.image), ingredient: texte(m.ingredient, 60), type: typeSur(m.type)
    };
  }
  for (const r of Array.isArray(brut.recettes) ? brut.recettes : []) {
    if (!r || !texte(r.nom, 120) || !texte(r.ingredients, 5000)) continue;
    let id = /^[\w-]{1,40}$/.test(r.id) ? r.id : nouvelId();
    if (ids.has(id)) id = nouvelId();
    ids.add(id);
    d.recettes.push({ id, nom: texte(r.nom, 120), ingredients: texte(r.ingredients, 5000), preparation: texte(r.preparation, 20000) });
  }
  const seuil = Number(brut.reglages?.seuil);
  if ([2, 3, 5, 7, 14].includes(seuil)) d.reglages.seuil = seuil;
  if (dateValide(brut.reglages?.sauvegarde)) d.reglages.sauvegarde = brut.reglages.sauvegarde;
  return d;
}

function charger() {
  const brut = localStorage.getItem(CLE);
  if (!brut) return;
  try {
    donnees = nettoyer(JSON.parse(brut));
  } catch {
    localStorage.setItem(CLE + '-illisible', brut); // on garde une copie plutôt que d'écraser
    toast('Les données enregistrées sont illisibles. Importez votre dernière sauvegarde.');
  }
}

function enregistrer() {
  try {
    localStorage.setItem(CLE, JSON.stringify(donnees));
    return true;
  } catch {
    toast("Le téléphone a refusé l'enregistrement. Exportez une sauvegarde, puis libérez de l'espace.");
    return false;
  }
}

// Applique un changement avec possibilité de revenir en arrière.
function modifier(message, action) {
  const avant = JSON.stringify(donnees);
  action();
  const ok = enregistrer();
  const ancien = JSON.parse(avant), faits = differences(ancien, donnees), inverses = differences(donnees, ancien);
  Foyer.noter(faits);
  afficher();
  // On n'annule que ce changement, pas ceux arrivés entre-temps de l'autre téléphone.
  if (ok && message) toast(message, () => {
    appliquerChangements(inverses); enregistrer(); Foyer.noter(inverses); afficher();
  });
  return ok;
}

/* ---------- Partage entre téléphones ---------- */
// Les données partagées, rangées par chemin : « stock/id », « recettes/id » ou « memoire/code ».
function aPlat(d) {
  const r = {};
  for (const { id, ...p } of d.stock) r['stock/' + id] = p;
  for (const { id, ...x } of d.recettes) r['recettes/' + id] = x;
  for (const [code, m] of Object.entries(d.memoire)) r['memoire/' + code] = m;
  return r;
}
const stable = o => JSON.stringify(Object.entries(o).sort(([a], [b]) => a < b ? -1 : 1));

function differences(avant, apres) {
  const a = aPlat(avant), b = aPlat(apres), r = {};
  for (const c of Object.keys(b)) if (!a[c] || stable(a[c]) !== stable(b[c])) r[c] = b[c];
  for (const c of Object.keys(a)) if (!b[c]) r[c] = null;
  return r;
}

function appliquerChangements(changements) {
  for (const [chemin, v] of Object.entries(changements)) {
    const [famille, id] = chemin.split('/');
    if (famille === 'memoire') { if (v) donnees.memoire[id] = v; else delete donnees.memoire[id]; continue; }
    donnees[famille] = donnees[famille].filter(x => x.id !== id);
    if (v) donnees[famille].push({ id, ...v });
  }
}

// Reçoit le contenu commun ; les réglages restent propres à chaque téléphone.
function remplacerPartage(tout) {
  const liste = o => Object.entries(o || {}).map(([id, x]) => ({ ...x, id }));
  const propre = nettoyer({ stock: liste(tout.stock), recettes: liste(tout.recettes), memoire: tout.memoire });
  if (!Object.keys(differences(donnees, propre)).length) return;
  donnees.stock = propre.stock;
  donnees.recettes = propre.recettes;
  donnees.memoire = propre.memoire;
  enregistrer();
  afficher();
}

function afficherFoyer() {
  $('foyer-aconfigurer').hidden = Foyer.configure;
  $('form-foyer').hidden = !Foyer.configure || Foyer.lie && !/mot de passe/.test(Foyer.detail);
  $('foyer-lie').hidden = !Foyer.lie;
  if (!$('foyer-email').value) $('foyer-email').value = Foyer.email;
  const n = Foyer.nbAttente();
  const reste = n ? ` ${n} changement${n > 1 ? 's' : ''} en attente d'envoi.` : '';
  $('foyer-etat').textContent = ({
    ok: 'À jour avec les autres téléphones.', envoi: 'Envoi des changements…', connexion: 'Connexion…',
    'hors-ligne': 'Hors ligne. La synchronisation reprendra toute seule.' + reste, refus: Foyer.detail + reste
  })[Foyer.etat] || '';
  const souci = Foyer.lie && (Foyer.etat === 'refus' || Foyer.etat === 'hors-ligne' && n);
  $('foyer-alerte').hidden = !souci;
  $('foyer-alerte').textContent = souci ? $('foyer-etat').textContent : '';
  Notifs.afficher();
}

let minuterieToast;
function toast(message, annuler) {
  clearTimeout(minuterieToast);
  $('toast-texte').textContent = message;
  $('toast-annuler').hidden = !annuler;
  $('toast-annuler').onclick = () => { $('toast').hidden = true; annuler(); };
  $('toast').hidden = false;
  minuterieToast = setTimeout(() => { $('toast').hidden = true; }, annuler ? 6000 : 5000);
}

/* ---------- Affichage du stock ---------- */
function tampon(j) {
  if (j === 0) return ['Auj.', ''];
  if (j < 0) return [`+${-j} j`, 'dépassé'];
  if (j < 100) return [`${j} j`, j === 1 ? 'demain' : 'restants'];
  return [`${Math.round(j / 30.4)} m`, 'restants'];
}

function lignProduit(p) {
  const j = joursRestants(p.date);
  const [gros, petit] = tampon(j);
  const detail = [`${p.type} ${dateLisible(p.date)}`, p.ingredient, p.qte > 1 ? `× ${p.qte}` : ''].filter(Boolean).join(', ');
  const conseil = j >= 0 ? '' : p.type === 'DLC' ? 'Ne plus consommer' : 'Souvent encore bon, à vérifier';
  const svg = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.8 2.8L16 9.6"/></svg>';
  return el('li', {},
    el('button', { type: 'button', className: 'produit', onclick: () => ouvrirProduit({ existant: p }) },
      el('span', { className: 'tampon' }, gros, petit && el('small', { textContent: petit })),
      el('span', { className: 'texte' },
        el('span', { className: 'nom', textContent: p.marque && !normaliser(p.nom).includes(normaliser(p.marque)) ? `${p.nom} (${p.marque})` : p.nom }),
        el('span', { className: 'detail', textContent: detail }),
        conseil && el('span', { className: 'conseil', textContent: conseil }))),
    el('button', { type: 'button', className: 'fini', innerHTML: svg, 'aria-label': `Retirer un « ${p.nom} » du stock`, onclick: () => retirerUn(p.id) }));
}

function retirerUn(id) {
  const p = donnees.stock.find(x => x.id === id);
  if (!p) return;
  const reste = p.qte - 1;
  modifier(reste ? `${p.nom} : il en reste ${reste}.` : `${p.nom} retiré du stock.`, () => {
    if (reste) p.qte = reste; else donnees.stock = donnees.stock.filter(x => x.id !== id);
  });
}

function afficher() {
  const { stock, reglages } = donnees;
  const tri = [...stock].sort((a, b) => a.date.localeCompare(b.date) || a.nom.localeCompare(b.nom, 'fr'));
  const etat = p => { const j = joursRestants(p.date); return j < 0 ? 'perime' : j <= reglages.seuil ? 'bientot' : 'apres'; };
  const nb = e => tri.filter(p => etat(p) === e).length;

  const morceaux = [];
  if (nb('perime')) morceaux.push(`${nb('perime')} hors date`);
  if (nb('bientot')) morceaux.push(`${nb('bientot')} à consommer vite`);
  $('resume').textContent = !stock.length ? '' : morceaux.length ? morceaux.join(', ') : 'Rien ne presse.';

  $('recherche').hidden = stock.length < 7 && !$('recherche').value;
  const q = normaliser($('recherche').value);
  const visibles = tri.filter(p => !q || normaliser(`${p.nom} ${p.marque} ${p.ingredient}`).includes(q));

  const liste = $('liste');
  liste.replaceChildren();
  if (!stock.length) {
    liste.append(el('div', { className: 'vide' },
      el('h2', { textContent: 'Votre stock est vide' }),
      el('p', { textContent: 'Scannez un premier produit, ou ajoutez-le à la main.' }),
      el('button', { type: 'button', className: 'btn principal', textContent: 'Scanner un produit', onclick: () => ouvrirScan() })));
  } else if (!visibles.length) {
    liste.append(el('div', { className: 'vide' }, el('p', { textContent: 'Aucun produit ne correspond à cette recherche.' })));
  }
  for (const [cle, titre] of [['perime', 'Date dépassée'], ['bientot', 'À consommer bientôt'], ['apres', 'Plus tard']]) {
    const produits = visibles.filter(p => etat(p) === cle);
    if (produits.length) liste.append(el('section', { className: `groupe-dates ${cle}` },
      el('h2', { textContent: titre }), el('ul', { className: 'produits' }, ...produits.map(lignProduit))));
  }

  afficherRecettes();

  $('seuil').value = String(reglages.seuil);
  $('derniere-sauvegarde').textContent = reglages.sauvegarde
    ? `Dernière sauvegarde : ${dateLisible(reglages.sauvegarde)}.` : 'Aucune sauvegarde pour le moment.';
}

function montrerVue(nom) {
  for (const v of ['stock', 'recettes', 'reglages']) {
    $('vue-' + v).hidden = v !== nom;
    if (v === nom) $('nav-' + v).setAttribute('aria-current', 'page'); else $('nav-' + v).removeAttribute('aria-current');
  }
  scrollTo(0, 0);
}

/* ---------- Ingrédients suggérés ---------- */
const echapper = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const motif = mot => new RegExp('(^|[^a-z0-9])' + normaliser(mot).split(' ').map(m => echapper(m) + '[sx]?').join(' ') + '($|[^a-z0-9])');
const LEXIQUE = INGREDIENTS.map(i => ({ nom: i.nom, mots: i.mots.map(m => ({ re: motif(m), poids: m.length })) }));

// Le nom du produit compte plus que ses catégories ; les termes précis plus que les courts.
function devinerIngredients(nom, categories = '') {
  const n = normaliser(nom).replace(/-/g, ' '), c = normaliser(categories).replace(/-/g, ' ');
  const notes = [];
  for (const i of LEXIQUE) {
    let note = 0;
    for (const { re, poids } of i.mots) {
      if (re.test(n)) note = Math.max(note, 100 + poids);
      else if (re.test(c)) note = Math.max(note, poids);
    }
    if (note) notes.push([note, i.nom]);
  }
  return notes.sort((a, b) => b[0] - a[0]).slice(0, 4).map(x => x[1]);
}

function majPucesIngredient() {
  const saisi = normaliser($('f-ingredient').value);
  let choix;
  if (saisi) {
    const connus = [...new Set([...donnees.stock.map(p => p.ingredient).filter(Boolean), ...INGREDIENTS.map(i => i.nom)])];
    choix = connus.filter(n => normaliser(n).includes(saisi) && normaliser(n) !== saisi)
      .sort((a, b) => normaliser(b).startsWith(saisi) - normaliser(a).startsWith(saisi)).slice(0, 5);
  } else {
    choix = devinerIngredients($('f-nom').value, fiche.categories);
  }
  $('puces-ingredient').replaceChildren(...choix.map(n => el('button', {
    type: 'button', textContent: n, onclick: () => { $('f-ingredient').value = n; erreur('ingredient', false); majPucesIngredient(); }
  })));
}

/* ---------- Fiche produit ---------- */
let fiche = {}; // { id?, code, marque, contenance, image, categories, qte }
let demande = 0; // numéro de la recherche en cours, pour ignorer les réponses tardives

const AIDE = {
  DLC: '« À consommer jusqu\'au » : produits frais. Ne pas dépasser.',
  DDM: '« À consommer de préférence avant » : se garde souvent au-delà.'
};
const typeChoisi = () => document.querySelector('input[name="type"]:checked').value;
function choisirType(t) {
  document.querySelector(`input[name="type"][value="${t}"]`).checked = true;
  $('aide-type').textContent = AIDE[t];
  const raccourcis = t === 'DLC' ? [['3 jours', 3], ['1 semaine', 7], ['2 semaines', 14]] : [['1 mois', 30], ['6 mois', 182], ['1 an', 365]];
  $('puces-date').replaceChildren(...raccourcis.map(([nom, j]) => el('button', {
    type: 'button', textContent: nom, onclick: () => {
      const d = new Date(); d.setHours(12); d.setDate(d.getDate() + j);
      $('f-date').value = iso(d); erreur('date', false);
    }
  })));
}

function erreur(champ, visible) {
  $('e-' + champ).hidden = !visible;
  if (visible) $('f-' + champ).setAttribute('aria-invalid', 'true'); else $('f-' + champ).removeAttribute('aria-invalid');
}

function info(message) { $('produit-info').textContent = message; $('produit-info').hidden = !message; }

function montrerImage(url) {
  const img = $('produit-image');
  img.hidden = !url;
  if (url) img.src = url; else img.removeAttribute('src');
}

function remplir(p) {
  Object.assign(fiche, { marque: p.marque || '', contenance: p.contenance || '', image: p.image || '', categories: p.categories || '' });
  if (!$('f-nom').value) $('f-nom').value = p.nom || '';
  if (!$('f-ingredient').value) $('f-ingredient').value = p.ingredient || '';
  montrerImage(fiche.image);
  majPucesIngredient();
}

async function ouvrirProduit({ existant = null, code = '' } = {}) {
  const numero = ++demande;
  fiche = { id: existant?.id, code: existant?.code || code, marque: '', contenance: '', image: '', categories: '', qte: existant?.qte || 1 };
  for (const c of ['nom', 'date', 'ingredient']) { $('f-' + c).value = existant?.[c] || ''; erreur(c, false); }
  $('produit-titre').textContent = existant ? 'Modifier le produit' : 'Nouveau produit';
  $('produit-supprimer').hidden = !existant;
  $('produit-suivant').hidden = !!existant || !code;
  $('qte').textContent = fiche.qte;
  choisirType(existant?.type || donnees.memoire[code]?.type || 'DLC');
  info('');
  remplir(existant || {});
  $('toast').hidden = true;
  if (!$('dlg-produit').open) $('dlg-produit').showModal();
  document.querySelector('.dlg-corps').scrollTop = 0;
  if (existant || !code) return;

  const connu = donnees.memoire[code];
  if (connu) { remplir(connu); info('Produit déjà connu : il ne manque que la date.'); return; }

  info('Recherche sur Open Food Facts…');
  const resultat = await chercherProduit(code);
  if (numero !== demande) return; // la fiche a été fermée ou changée entre-temps
  if (resultat.produit) {
    remplir(resultat.produit);
    info([resultat.produit.marque, resultat.produit.contenance].filter(Boolean).join(', ')
      || 'Produit trouvé sur Open Food Facts.');
  } else if (resultat.erreur) {
    info('Open Food Facts ne répond pas. Saisissez le nom vous-même, le code est conservé.');
  } else {
    info(code.length === 13 && code[0] === '2'
      ? 'Ce code est interne au magasin (produit pesé ou emballé sur place). Saisissez le nom vous-même.'
      : 'Produit absent d\'Open Food Facts. Saisissez son nom : il sera reconnu la prochaine fois.');
  }
}

async function chercherProduit(code) {
  const champs = 'product_name_fr,product_name,generic_name_fr,brands,quantity,categories_tags_fr,image_front_small_url';
  const arret = new AbortController();
  const minuterie = setTimeout(() => arret.abort(), 10000);
  try {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}.json?lc=fr&fields=${champs}&app_name=StockCuisine`, { signal: arret.signal });
    if (!r.ok && r.status !== 404) return { erreur: true };
    const d = await r.json();
    if (d.status !== 1 || !d.product) return {};
    const p = d.product;
    const nom = texte(p.product_name_fr, 120) || texte(p.product_name, 120) || texte(p.generic_name_fr, 120);
    if (!nom) return {};
    return { produit: {
      nom, marque: texte(p.brands, 200).split(',')[0].trim().slice(0, 80),
      contenance: texte(p.quantity, 40).replace(/\s*[e℮]$/, ''), image: imageSure(p.image_front_small_url),
      categories: [p.generic_name_fr, ...(Array.isArray(p.categories_tags_fr) ? p.categories_tags_fr : [])].filter(Boolean).join(' ; ')
    } };
  } catch {
    return { erreur: true };
  } finally {
    clearTimeout(minuterie);
  }
}

function fermerProduit() { demande++; if ($('dlg-produit').open) $('dlg-produit').close(); }

function validerProduit() {
  const v = { nom: $('f-nom').value.trim(), date: $('f-date').value, ingredient: $('f-ingredient').value.trim() };
  const fautes = ['nom', 'date', 'ingredient'].filter(c => {
    const faux = c === 'date' ? !dateValide(v.date) : !v[c];
    erreur(c, faux);
    return faux;
  });
  if (fautes.length) { $('f-' + fautes[0]).scrollIntoView({ block: 'center' }); $('f-' + fautes[0]).focus(); return null; }

  const p = { id: fiche.id || nouvelId(), code: fiche.code, marque: fiche.marque, contenance: fiche.contenance, image: fiche.image, type: typeChoisi(), qte: fiche.qte, ...v };
  const ok = modifier(fiche.id ? 'Produit modifié.' : `${p.nom} ajouté au stock.`, () => {
    if (p.code) donnees.memoire[p.code] = { nom: p.nom, marque: p.marque, contenance: p.contenance, image: p.image, ingredient: p.ingredient, type: p.type };
    const i = donnees.stock.findIndex(x => x.id === p.id);
    if (i >= 0) { donnees.stock[i] = p; return; }
    const jumeau = donnees.stock.find(x => ['code', 'nom', 'date', 'type', 'ingredient'].every(c => x[c] === p[c]));
    if (jumeau) jumeau.qte = Math.min(99, jumeau.qte + p.qte); else donnees.stock.push(p);
  });
  fermerProduit();
  return ok ? p : null;
}

/* ---------- Lecteur de codes-barres ---------- */
const CDN = 'https://cdn.jsdelivr.net/npm/zxing-wasm@3.1.9/dist/';
let lecteurPret;
function chargerLecteur() {
  lecteurPret ??= (async () => {
    await new Promise((ok, ko) => document.head.append(el('script', {
      src: CDN + 'iife/reader/index.js', integrity: 'sha256-RWonoQnPxgGWlfGd5jToqsnpKwuYR1cDbeRno8TzEFc=',
      crossOrigin: 'anonymous', onload: ok, onerror: ko
    })));
    const r = await fetch(CDN + 'reader/zxing_reader.wasm', { integrity: 'sha256-mDVM1lPKRd2HVnPDSrSw6ZVnLz7adY1qt5oe2Ld4EfE=' });
    if (!r.ok) throw new Error('wasm');
    await ZXingWASM.prepareZXingModule({ overrides: { wasmBinary: await r.arrayBuffer() }, fireImmediately: true });
  })().catch(e => { lecteurPret = null; throw e; });
  return lecteurPret;
}

function codeCorrect(c) {
  if (!/^(\d{8}|\d{12,13})$/.test(c)) return false;
  const s = [...c].reverse().reduce((t, x, i) => t + Number(x) * (i % 2 ? 3 : 1), 0);
  return s % 10 === 0;
}

let flux = null, session = 0;
const dire = m => { $('scan-message').textContent = m; };

async function ouvrirScan(message) {
  const moi = ++session;
  $('code-saisi').value = '';
  $('scan-lampe').hidden = true;
  $('scan-lampe').setAttribute('aria-pressed', 'false');
  $('toast').hidden = true;
  if (!$('dlg-scan').open) $('dlg-scan').showModal();
  dire(message || 'Ouverture de la caméra…');

  if (!navigator.mediaDevices?.getUserMedia) { dire('La caméra n\'est pas accessible ici. Tapez le numéro du code-barres.'); return; }
  let nouveau;
  try {
    nouveau = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
  } catch (e) {
    if (moi === session) dire(e.name === 'NotAllowedError'
      ? 'Caméra refusée. Autorisez-la dans Réglages > Apps > Safari > Appareil photo, ou tapez le numéro.'
      : 'La caméra ne s\'ouvre pas. Fermez les autres applis qui l\'utilisent, ou tapez le numéro.');
    return;
  }
  if (moi !== session) { nouveau.getTracks().forEach(t => t.stop()); return; }
  flux = nouveau;
  $('video').srcObject = flux;
  $('video').play().catch(() => {});

  // Un léger zoom permet de rester à une distance où l'iPhone fait la mise au point.
  const piste = flux.getVideoTracks()[0];
  const capacites = piste.getCapabilities?.() || {};
  if (capacites.zoom?.max >= 2) piste.applyConstraints({ advanced: [{ zoom: 2 }] }).catch(() => {});
  $('scan-lampe').hidden = !capacites.torch;

  try { await chargerLecteur(); } catch {
    if (moi === session) dire('Le lecteur n\'a pas pu se charger. Vérifiez la connexion, ou tapez le numéro.');
    return;
  }
  if (moi !== session) return;
  dire(message || 'Placez le code-barres dans le cadre, à environ 20 cm.');
  boucleLecture(moi);
}

async function boucleLecture(moi) {
  const video = $('video'), toile = document.createElement('canvas');
  const ctx = toile.getContext('2d', { willReadFrequently: true });
  let precedent = '', echecs = 0;
  while (moi === session) {
    if (video.readyState >= 2 && video.videoWidth) {
      const k = Math.min(1, 1280 / Math.max(video.videoWidth, video.videoHeight));
      toile.width = Math.round(video.videoWidth * k);
      toile.height = Math.round(video.videoHeight * k);
      ctx.drawImage(video, 0, 0, toile.width, toile.height);
      try {
        const lus = await ZXingWASM.readBarcodes(ctx.getImageData(0, 0, toile.width, toile.height),
          { formats: ['EAN13', 'EAN8', 'UPCA'], tryHarder: true, maxNumberOfSymbols: 1 });
        if (moi !== session) return;
        echecs = 0;
        const code = lus[0]?.text || '';
        if (code && codeCorrect(code)) {
          if (code === precedent) { codeTrouve(code); return; } // deux lectures identiques
          precedent = code;
        }
      } catch (e) {
        if (++echecs === 5) { console.error(e); dire('La lecture ne fonctionne pas. Tapez le numéro du code-barres.'); return; }
      }
    }
    await new Promise(r => setTimeout(r, 100));
  }
}

function fermerScan() {
  session++;
  flux?.getTracks().forEach(t => t.stop());
  flux = null;
  $('video').srcObject = null;
  if ($('dlg-scan').open) $('dlg-scan').close();
}

function codeTrouve(code) { fermerScan(); ouvrirProduit({ code }); }

/* ---------- Fichiers : sauvegarde et calendrier ---------- */
async function donnerFichier(nom, type, contenu) {
  const fichier = new File([contenu], nom, { type });
  if (navigator.maxTouchPoints > 0 && navigator.canShare?.({ files: [fichier] })) {
    try { await navigator.share({ files: [fichier] }); return true; }
    catch (e) { if (e.name === 'AbortError') return false; }
  }
  const url = URL.createObjectURL(fichier);
  const lien = el('a', { href: url, download: nom });
  document.body.append(lien); lien.click(); lien.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return true;
}

async function exporterSauvegarde() {
  const copie = { ...donnees, reglages: { ...donnees.reglages, sauvegarde: aujourdhui() } };
  if (await donnerFichier(`stock-cuisine-${aujourdhui()}.json`, 'application/json', JSON.stringify(copie, null, 2))) {
    donnees.reglages.sauvegarde = aujourdhui();
    enregistrer(); afficher();
    toast('Sauvegarde exportée.');
  }
}

let aImporter = null;
async function lireImport(fichier) {
  try { aImporter = nettoyer(JSON.parse(await fichier.text())); }
  catch { toast('Ce fichier n\'est pas une sauvegarde de Stock cuisine.'); return; }
  const s = (x, mot) => `${x} ${mot}${x > 1 ? 's' : ''}`, n = d => `${s(d.stock.length, 'produit')}, ${s(d.recettes.length, 'recette')}`;
  $('import-texte').textContent = `La sauvegarde contient : ${n(aImporter)}. Elle remplacera ${Foyer.lie ? 'les données communes, sur tous les téléphones' : 'vos données actuelles'} (${n(donnees)}).`;
  $('dlg-import').showModal();
}

const icsTexte = s => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([,;])/g, '\\$1');
// Une ligne .ics ne dépasse pas 75 octets ; la suite commence par une espace.
function icsPlier(ligne) {
  const enc = new TextEncoder();
  let sortie = '', taille = 0;
  for (const c of ligne) {
    const t = enc.encode(c).length;
    if (taille + t > 74) { sortie += '\r\n '; taille = 1; }
    sortie += c; taille += t;
  }
  return sortie;
}

function creerICS(produits) {
  const lignes = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Stock cuisine//FR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  const horodatage = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  for (const p of produits) {
    const fin = new Date(jourUTC(p.date) + 864e5).toISOString().slice(0, 10);
    const titre = `${p.type} : ${p.nom}${p.qte > 1 ? ` (x${p.qte})` : ''}`;
    lignes.push('BEGIN:VEVENT', `UID:${p.id}@stock-cuisine`, `DTSTAMP:${horodatage}`,
      `DTSTART;VALUE=DATE:${p.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${fin.replace(/-/g, '')}`,
      `SUMMARY:${icsTexte(titre)}`, `DESCRIPTION:${icsTexte(`Ingrédient : ${p.ingredient}`)}`, 'TRANSP:TRANSPARENT',
      'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsTexte(titre)}`, 'TRIGGER:-PT6H', 'END:VALARM', 'END:VEVENT');
  }
  lignes.push('END:VCALENDAR');
  return lignes.map(icsPlier).join('\r\n') + '\r\n';
}

function exporterICS() {
  const produits = donnees.stock.filter(p => joursRestants(p.date) >= 0).sort((a, b) => a.date.localeCompare(b.date));
  if (!produits.length) { toast('Aucune date à venir dans votre stock.'); return; }
  donnerFichier(`peremptions-${aujourdhui()}.ics`, 'text/calendar', creerICS(produits));
}

/* ---------- Branchements ---------- */
$('nav-stock').onclick = () => montrerVue('stock');
$('nav-recettes').onclick = () => montrerVue('recettes');
$('nav-reglages').onclick = () => montrerVue('reglages');
$('nav-scan').onclick = () => ouvrirScan();
$('btn-manuel').onclick = () => ouvrirProduit();
$('recherche').oninput = afficher;
brancherRecettes();

$('scan-fermer').onclick = fermerScan;
$('dlg-scan').oncancel = e => { e.preventDefault(); fermerScan(); };
$('scan-manuel').onclick = () => { fermerScan(); ouvrirProduit(); };
$('scan-lampe').onclick = async () => {
  const allumer = $('scan-lampe').getAttribute('aria-pressed') !== 'true';
  try {
    await flux.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: allumer }] });
    $('scan-lampe').setAttribute('aria-pressed', String(allumer));
  } catch { $('scan-lampe').hidden = true; }
};
$('form-code').onsubmit = e => {
  e.preventDefault();
  const code = $('code-saisi').value.replace(/\D/g, '');
  if (codeCorrect(code)) codeTrouve(code); else dire('Ce numéro est incomplet ou contient une erreur. Vérifiez les 8 ou 13 chiffres.');
};

$('produit-annuler').onclick = fermerProduit;
$('dlg-produit').oncancel = e => { e.preventDefault(); fermerProduit(); };
$('form-produit').onsubmit = e => { e.preventDefault(); validerProduit(); };
$('produit-suivant').onclick = () => { const p = validerProduit(); if (p) ouvrirScan(`${p.nom} ajouté. Scannez le suivant.`); };
$('produit-supprimer').onclick = () => {
  const { id } = fiche, nom = donnees.stock.find(p => p.id === id)?.nom;
  modifier(`${nom} supprimé.`, () => { donnees.stock = donnees.stock.filter(p => p.id !== id); });
  fermerProduit();
};
$('produit-image').onerror = () => montrerImage('');
$('f-nom').oninput = () => { erreur('nom', false); majPucesIngredient(); };
$('f-date').oninput = () => erreur('date', false);
$('f-ingredient').oninput = () => { erreur('ingredient', false); majPucesIngredient(); };
document.querySelectorAll('input[name="type"]').forEach(r => { r.onchange = () => choisirType(r.value); });
const changerQte = d => { fiche.qte = Math.min(99, Math.max(1, fiche.qte + d)); $('qte').textContent = fiche.qte; };
$('qte-moins').onclick = () => changerQte(-1);
$('qte-plus').onclick = () => changerQte(1);

$('seuil').onchange = () => { donnees.reglages.seuil = Number($('seuil').value); enregistrer(); afficher(); Notifs.inscrire(); };
$('btn-notif').onclick = () => Notifs.basculer();
$('btn-ics').onclick = exporterICS;
$('btn-export').onclick = exporterSauvegarde;
$('btn-import').onclick = () => $('fichier-import').click();
$('fichier-import').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) lireImport(f); };
$('import-non').onclick = () => $('dlg-import').close();
$('import-ok').onclick = () => {
  $('dlg-import').close();
  modifier('Sauvegarde importée.', () => { donnees = aImporter; });
  montrerVue('stock');
};

$('form-foyer').onsubmit = async e => {
  e.preventDefault();
  const bouton = $('foyer-relier');
  $('foyer-erreur').hidden = true;
  bouton.disabled = true; bouton.textContent = 'Connexion…';
  try {
    await Foyer.connecter($('foyer-email').value.trim(), $('foyer-passe').value);
    $('foyer-passe').value = '';
  } catch (err) {
    $('foyer-erreur').textContent = err instanceof TypeError ? 'Pas de connexion internet.' : err.message;
    $('foyer-erreur').hidden = false;
  } finally { bouton.disabled = false; bouton.textContent = 'Relier ce téléphone'; }
};
$('foyer-delier').onclick = () => { Notifs.desactiver(); Foyer.deconnecter(); toast('Téléphone délié. Son stock actuel reste affiché.'); };

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if ($('dlg-scan').open) fermerScan(); } // libère la caméra
  else afficher(); // le nombre de jours a pu changer
});

/* ---------- Démarrage ---------- */
charger();
afficher();
afficherFoyer();
Foyer.ouvrir();
const installee = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
$('astuce-install').hidden = installee || !/iPhone|iPad/.test(navigator.userAgent);
navigator.storage?.persist?.().catch(() => {});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
setTimeout(() => chargerLecteur().catch(() => {}), 1500); // prêt avant le premier scan
