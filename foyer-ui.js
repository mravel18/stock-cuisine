'use strict';
/* Écran « Compte et partage ». */
let modeCompte = 'creer';

// Demande une confirmation, avec mot de passe si besoin. Renvoie false, true ou le mot de passe.
function confirmer(titre, message, bouton, { passe = false, danger = false } = {}) {
  return new Promise(ok => {
    const d = $('dlg-confirmer');
    $('confirmer-titre').textContent = titre;
    $('confirmer-texte').textContent = message;
    $('confirmer-ok').textContent = bouton;
    $('confirmer-ok').className = danger ? 'btn danger' : 'btn principal';
    $('confirmer-groupe-passe').hidden = !passe;
    $('confirmer-passe').value = '';
    let reponse = false;
    $('form-confirmer').onsubmit = e => {
      e.preventDefault();
      if (passe && !$('confirmer-passe').value) { $('confirmer-passe').focus(); return; }
      reponse = passe ? $('confirmer-passe').value : true;
      d.close();
    };
    $('confirmer-non').onclick = () => d.close();
    d.onclose = () => { $('confirmer-passe').value = ''; ok(reponse); };
    d.showModal();
  });
}

const expliquer = e => e instanceof TypeError ? 'Pas de connexion internet.' : e.message || 'L\'opération a échoué. Réessayez.';

// Lance une action en bloquant le bouton, et affiche l'erreur éventuelle.
async function agir(bouton, zoneErreur, action) {
  $(zoneErreur).hidden = true;
  const b = $(bouton), texte = b.textContent;
  b.disabled = true; b.textContent = 'Un instant…';
  try { await action(); } catch (e) {
    console.error(e);
    $(zoneErreur).textContent = expliquer(e);
    $(zoneErreur).hidden = false;
  } finally { b.disabled = false; b.textContent = texte; choisirMode(modeCompte); }
}

function choisirMode(mode) {
  modeCompte = mode;
  const creer = mode === 'creer';
  $('groupe-prenom').hidden = !creer;
  $('compte-valider').textContent = creer ? 'Créer mon compte' : 'Se connecter';
  $('compte-autre').textContent = creer ? 'J\'ai déjà un compte' : 'Créer un compte';
  $('compte-oublie').hidden = creer;
  $('compte-passe').autocomplete = creer ? 'new-password' : 'current-password';
}

function afficherFoyer() {
  const lie = Foyer.lie, exclu = Foyer.etat === 'exclu', reconnexion = lie && /mot de passe/.test(Foyer.detail);
  $('foyer-aconfigurer').hidden = Foyer.configure;
  $('bloc-connexion').hidden = !Foyer.configure || lie && !reconnexion;
  $('compte-intro').hidden = lie;
  if (reconnexion && !$('compte-email').value) { $('compte-email').value = Foyer.email; choisirMode('connecter'); }
  $('bloc-foyer').hidden = !lie;

  const n = Foyer.nbAttente();
  const reste = n ? ` ${n} changement${n > 1 ? 's' : ''} en attente d'envoi.` : '';
  $('foyer-etat').textContent = ({
    ok: 'Connecté et à jour.', envoi: 'Envoi des changements…', connexion: 'Connexion…',
    'hors-ligne': 'Hors ligne. La synchronisation reprendra toute seule.' + reste, refus: Foyer.detail + reste,
    exclu: 'Vous ne faites plus partie de ce foyer. Vous pouvez en rejoindre un autre, ou repartir de votre côté avec une copie des données.'
  })[Foyer.etat] || '';
  $('foyer-compte').textContent = Foyer.email;

  const membres = Foyer.membres(), partage = membres.length > 1;
  $('bloc-membres').hidden = !membres.length;
  $('membres').replaceChildren(...membres.map(m => el('li', {},
    el('span', { textContent: m.uid === Foyer.uid ? `${m.nom} (vous)` : m.nom }),
    m.uid === Foyer.uid ? null : el('button', { type: 'button', className: 'btn-texte', textContent: 'Retirer', 'aria-label': `Retirer ${m.nom} du foyer`, onclick: () => retirerMembre(m) }))));
  $('foyer-seul').hidden = partage;
  $('btn-quitter').hidden = !partage && !exclu;
  $('btn-quitter').textContent = exclu ? 'Repartir avec mon propre foyer' : 'Quitter ce foyer';
  $('foyer-id').textContent = Foyer.id ? `Identifiant du foyer : ${Foyer.id}` : '';

  const souci = lie && (Foyer.etat === 'refus' || exclu || Foyer.etat === 'hors-ligne' && n);
  $('foyer-alerte').hidden = !souci;
  $('foyer-alerte').textContent = !souci ? '' : exclu ? 'Vous ne faites plus partie de ce foyer. Ouvrez Réglages > Compte et partage.' : $('foyer-etat').textContent;
  Notifs.afficher();
}

async function retirerMembre(m) {
  if (!await confirmer(`Retirer ${m.nom} ?`, 'Cette personne ne verra plus le stock ni les recettes de ce foyer. Elle pourra garder une copie de ce qui est déjà sur son téléphone.', 'Retirer', { danger: true })) return;
  agir('btn-inviter', 'foyer-erreur', () => Foyer.retirer(m.uid));
}

function brancherFoyer() {
  choisirMode('creer');
  $('compte-autre').onclick = () => { $('compte-erreur').hidden = true; choisirMode(modeCompte === 'creer' ? 'connecter' : 'creer'); };
  $('form-compte').onsubmit = e => {
    e.preventDefault();
    agir('compte-valider', 'compte-erreur', async () => {
      const email = $('compte-email').value.trim(), passe = $('compte-passe').value, nom = $('compte-prenom').value.trim();
      if (modeCompte === 'creer') {
        if (!nom) throw new Error('Indiquez votre prénom.');
        await Foyer.inscription(email, passe, nom);
      } else await Foyer.connexion(email, passe);
      $('compte-passe').value = ''; $('compte-email').value = ''; $('compte-prenom').value = '';
    });
  };
  $('compte-oublie').onclick = () => agir('compte-oublie', 'compte-erreur', async () => {
    const email = $('compte-email').value.trim();
    if (!email) throw new Error('Indiquez d\'abord votre adresse e-mail.');
    await Foyer.motDePasseOublie(email);
    toast('Si un compte existe, un e-mail vient d\'être envoyé. Regardez aussi les indésirables.');
  });

  $('btn-inviter').onclick = () => agir('btn-inviter', 'foyer-erreur', async () => {
    const code = (await Foyer.inviter()).replace(/^(.{5})/, '$1-');
    $('invitation').hidden = false;
    $('invitation-code').textContent = code;
  });
  $('invitation-partager').onclick = async () => {
    const adresse = new URL('./', location.href).href;
    const message = `Rejoins mon foyer dans l'appli Stock cuisine.\n1. Ouvre ${adresse} dans Safari, puis Partager > Sur l'écran d'accueil.\n2. Ouvre l'appli depuis son icône et crée ton compte dans Réglages.\n3. Entre ce code dans « Rejoindre un foyer » : ${$('invitation-code').textContent}\nLe code sert une seule fois et expire dans deux jours.`;
    try {
      if (navigator.share) await navigator.share({ text: message });
      else { await navigator.clipboard.writeText(message); toast('Invitation copiée.'); }
    } catch (e) { if (e.name !== 'AbortError') toast('Partage impossible. Recopiez le code à la main.'); }
  };
  $('form-rejoindre').onsubmit = e => {
    e.preventDefault();
    agir('btn-rejoindre', 'foyer-erreur', async () => {
      const invitation = await Foyer.verifierCode($('code-invitation').value);
      const message = Foyer.etat === 'exclu' ? 'Le contenu de ce foyer remplacera la copie présente sur ce téléphone.'
        : Foyer.seul() ? 'Vos produits et vos recettes rejoindront ceux de ce foyer, et tous ses membres les verront.'
          : 'Vous quitterez votre foyer actuel. Son stock et ses recettes resteront à ses autres membres.';
      if (!await confirmer('Rejoindre ce foyer ?', message, 'Rejoindre')) return;
      await Foyer.rejoindre(invitation);
      $('code-invitation').value = ''; $('invitation').hidden = true;
      toast('Vous avez rejoint le foyer.');
    });
  };
  $('btn-quitter').onclick = async () => {
    if (Foyer.etat !== 'exclu' && !await confirmer('Quitter ce foyer ?', 'Vous gardez une copie du stock et des recettes dans votre propre foyer. Les deux évolueront ensuite séparément.', 'Quitter', { danger: true })) return;
    agir('btn-quitter', 'foyer-erreur', async () => { await Foyer.quitter(); $('invitation').hidden = true; toast('Vous avez maintenant votre propre foyer.'); });
  };
  $('btn-deconnexion').onclick = async () => {
    const n = Foyer.nbAttente();
    const perte = n ? ` Attention : ${n} changement${n > 1 ? 's' : ''} pas encore envoyé${n > 1 ? 's' : ''} ser${n > 1 ? 'ont' : 'a'} perdu${n > 1 ? 's' : ''}.` : '';
    if (!await confirmer('Se déconnecter ?', 'Le stock et les recettes seront retirés de ce téléphone. Vous les retrouverez en vous reconnectant.' + perte, 'Se déconnecter', { danger: !!n })) return;
    Notifs.desactiver();
    agir('btn-deconnexion', 'foyer-erreur', () => Foyer.deconnecter());
  };
  $('btn-supprimer-compte').onclick = async () => {
    const passe = await confirmer('Supprimer votre compte ?', Foyer.seul() ? 'Votre compte, votre stock et vos recettes seront définitivement effacés.' : 'Votre compte sera définitivement effacé. Le stock et les recettes restent aux autres membres du foyer.', 'Supprimer définitivement', { passe: true, danger: true });
    if (!passe) return;
    agir('btn-supprimer-compte', 'foyer-erreur', async () => { await Foyer.supprimerCompte(passe); Notifs.desactiver(); toast('Votre compte est supprimé.'); });
  };
}
