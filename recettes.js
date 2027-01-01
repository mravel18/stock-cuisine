'use strict';
/* Recettes : saisie, et classement selon ce qu'il faut consommer en premier. */

const TOUJOURS_LA = new Set(['sel', 'poivre', 'eau']); // jamais signalés comme manquants
const memoCanon = new Map();

// « 3 belles courgettes » et « courgette » désignent le même ingrédient : le terme connu le plus précis l'emporte.
function ingredientConnu(texteLibre) {
  const t = normaliser(texteLibre).replace(/-/g, ' ');
  if (!memoCanon.has(t)) {
    let nom = '', poids = 0;
    for (const i of LEXIQUE) for (const m of i.mots) if (m.poids > poids && m.re.test(t)) { nom = i.nom; poids = m.poids; }
    memoCanon.set(t, { nom, poids });
  }
  return memoCanon.get(t);
}

const lignesRecette = r => r.ingredients.split('\n').map(l => l.replace(/^[\s•*–-]+/, '').trim()).filter(l => l && !l.endsWith(':'));

// Produits encore consommables : une DLC dépassée ne compte pas, une DDM dépassée oui.
function stockUtilisable() {
  return donnees.stock.map(p => ({ p, j: joursRestants(p.date), connu: ingredientConnu(p.ingredient).nom }))
    .filter(x => x.j >= 0 || x.p.type === 'DDM').sort((a, b) => a.j - b.j);
}

function analyserRecette(r, stock = stockUtilisable()) {
  const seuil = donnees.reglages.seuil, vus = new Set();
  let score = 0;
  const lignes = lignesRecette(r).map(ligne => {
    const connu = ingredientConnu(ligne);
    // Ingrédient absent de la liste (saisi par vous) : on cherche ses mots dans la ligne.
    const perso = stock.filter(x => !x.connu && x.p.ingredient && normaliser(x.p.ingredient).length > connu.poids
      && motif(x.p.ingredient.replace(/-/g, ' ')).test(normaliser(ligne).replace(/-/g, ' ')));
    const trouve = perso[0] || (connu.nom && stock.find(x => x.connu === connu.nom)) || null;
    const base = !trouve && TOUJOURS_LA.has(connu.nom);
    const presse = !!trouve && trouve.j <= seuil;
    if (presse && !vus.has(trouve.p.id)) {
      vus.add(trouve.p.id);
      // Plus la date est proche, plus la recette remonte ; une DLC compte double.
      // Une DDM déjà dépassée n'est pas urgente : elle compte peu.
      score += trouve.j < 0 ? 0.25 : (trouve.p.type === 'DLC' ? 2 : 1) / (trouve.j + 1);
    }
    return { ligne, nom: connu.nom || ligne, trouve, presse, base };
  });
  const unique = l => [...new Set(l)];
  return {
    r, lignes, score,
    urgents: [...new Map(lignes.filter(l => l.presse).map(l => [l.trouve.p.id, l.trouve])).values()].sort((a, b) => a.j - b.j),
    manquants: unique(lignes.filter(l => !l.trouve && !l.base).map(l => l.nom))
  };
}

const echeance = j => j < 0 ? 'DDM dépassée' : j === 0 ? 'aujourd\'hui' : j === 1 ? 'demain' : `dans ${j} jours`;

function classerRecettes() {
  const stock = stockUtilisable();
  return donnees.recettes.map(r => analyserRecette(r, stock)).sort((a, b) =>
    b.score - a.score || a.manquants.length - b.manquants.length || a.r.nom.localeCompare(b.r.nom, 'fr'));
}

function afficherRecettes() {
  const q = normaliser($('recherche-recette').value);
  $('recherche-recette').hidden = donnees.recettes.length < 7 && !q;
  const liste = $('liste-recettes');
  liste.replaceChildren();
  if (!donnees.recettes.length) {
    liste.append(el('div', { className: 'vide' },
      el('h2', { textContent: 'Aucune recette' }),
      el('p', { textContent: 'Ajoutez les plats que vous faites souvent. Ceux qui utilisent vos produits à finir passeront en tête.' }),
      el('button', { type: 'button', className: 'btn principal', textContent: 'Ajouter une recette', onclick: () => modifierRecette() })));
    return;
  }
  const visibles = classerRecettes().filter(a => !q || normaliser(`${a.r.nom} ${a.r.ingredients}`).includes(q));
  if (!visibles.length) liste.append(el('div', { className: 'vide' }, el('p', { textContent: 'Aucune recette ne correspond à cette recherche.' })));
  for (const [classe, titre, groupe] of [
    ['bientot', 'À cuisiner en priorité', visibles.filter(a => a.score > 0)],
    ['apres', 'Autres recettes', visibles.filter(a => a.score === 0)]
  ]) {
    if (!groupe.length) continue;
    liste.append(el('section', { className: `groupe-dates ${classe}` }, el('h2', { textContent: titre }),
      el('ul', { className: 'produits' }, ...groupe.map(a => el('li', {},
        el('button', { type: 'button', className: 'produit recette', onclick: () => voirRecette(a.r.id) },
          el('span', { className: 'texte' },
            el('span', { className: 'nom', textContent: a.r.nom }),
            a.urgents.length ? el('span', { className: 'a-finir', textContent: 'À finir : ' + a.urgents.map(x => `${x.p.ingredient || x.p.nom} (${echeance(x.j)})`).join(', ') }) : null,
            el('span', { className: 'detail', textContent: a.manquants.length ? 'Il manque : ' + a.manquants.join(', ') : 'Vous avez tous les ingrédients.' }))))))));
  }
}

/* ---------- Lecture d'une recette ---------- */
let recetteOuverte = null;
function voirRecette(id) {
  const r = donnees.recettes.find(x => x.id === id);
  if (!r) return;
  recetteOuverte = id;
  $('voir-nom').textContent = r.nom;
  $('voir-ingredients').replaceChildren(...analyserRecette(r).lignes.map(l => el('li', { className: l.presse ? 'presse' : l.trouve || l.base ? 'present' : 'absent' },
    el('span', { textContent: l.ligne }),
    el('small', { textContent: l.trouve ? `${l.trouve.p.nom}, ${l.trouve.p.type} ${dateLisible(l.trouve.p.date)}` : l.base ? '' : 'Pas en stock' }))));
  $('voir-preparation').textContent = r.preparation;
  $('voir-bloc-preparation').hidden = !r.preparation;
  $('toast').hidden = true;
  $('dlg-voir').showModal();
  $('dlg-voir').scrollTop = 0;
}

/* ---------- Saisie ---------- */
let recetteId = null;
function erreurRecette(champ, visible) {
  $(`e-r-${champ}`).hidden = !visible;
  if (visible) $(`r-${champ}`).setAttribute('aria-invalid', 'true'); else $(`r-${champ}`).removeAttribute('aria-invalid');
}

function modifierRecette(r = null) {
  recetteId = r?.id || null;
  for (const c of ['nom', 'ingredients', 'preparation']) $('r-' + c).value = r?.[c] || '';
  erreurRecette('nom', false); erreurRecette('ingredients', false);
  $('recette-titre').textContent = r ? 'Modifier la recette' : 'Nouvelle recette';
  $('recette-supprimer').hidden = !r;
  majReconnus();
  $('toast').hidden = true;
  $('dlg-recette').showModal();
  $('dlg-recette').querySelector('.dlg-corps').scrollTop = 0;
}

// Montre tout de suite quels produits du stock la recette utilisera.
function majReconnus() {
  const { lignes } = analyserRecette({ ingredients: $('r-ingredients').value });
  const noms = [...new Set(lignes.filter(l => l.trouve).map(l => l.trouve.p.ingredient || l.nom))];
  $('r-reconnus').textContent = noms.length ? 'Dans votre stock : ' + noms.join(', ') + '.' : '';
}

function validerRecette() {
  const r = { id: recetteId || nouvelId(), nom: $('r-nom').value.trim(), ingredients: $('r-ingredients').value.trim(), preparation: $('r-preparation').value.trim() };
  const sansNom = !r.nom, sansIngredient = !lignesRecette(r).length;
  erreurRecette('nom', sansNom); erreurRecette('ingredients', sansIngredient);
  if (sansNom || sansIngredient) { $(sansNom ? 'r-nom' : 'r-ingredients').focus(); return; }
  modifier(recetteId ? 'Recette modifiée.' : `${r.nom} ajoutée à vos recettes.`, () => {
    donnees.recettes = donnees.recettes.filter(x => x.id !== r.id).concat(r);
  });
  $('dlg-recette').close();
}

function brancherRecettes() {
  $('btn-recette').onclick = () => modifierRecette();
  $('recherche-recette').oninput = afficherRecettes;
  $('voir-fermer').onclick = () => $('dlg-voir').close();
  $('voir-modifier').onclick = () => {
    $('dlg-voir').close();
    const r = donnees.recettes.find(x => x.id === recetteOuverte);
    if (r) modifierRecette(r);
  };
  $('recette-annuler').onclick = () => $('dlg-recette').close();
  $('form-recette').onsubmit = e => { e.preventDefault(); validerRecette(); };
  $('r-nom').oninput = () => erreurRecette('nom', false);
  $('r-ingredients').oninput = () => { erreurRecette('ingredients', false); majReconnus(); };
  $('recette-supprimer').onclick = () => {
    const nom = donnees.recettes.find(x => x.id === recetteId)?.nom;
    modifier(`${nom} supprimée.`, () => { donnees.recettes = donnees.recettes.filter(x => x.id !== recetteId); });
    $('dlg-recette').close();
  };
}
