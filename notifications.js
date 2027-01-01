'use strict';
/* Notifications : ce téléphone s'inscrit dans la base commune, le script Google envoie les alertes. */
const Notifs = (() => {
  const CLE_APPAREIL = 'stock-cuisine-appareil';
  let appareil = null, abonnement = null, verifie = false, occupe = false, erreurNotif = '';
  try { appareil = JSON.parse(localStorage.getItem(CLE_APPAREIL)); } catch { /* nouvel appareil */ }
  if (!appareil?.id) appareil = { id: crypto.randomUUID(), actif: false };
  const memoriser = () => { try { localStorage.setItem(CLE_APPAREIL, JSON.stringify(appareil)); } catch { /* sans gravité */ } };

  const possible = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const clePublique = () => Foyer.clePush;
  const b64 = tampon => btoa(String.fromCharCode(...new Uint8Array(tampon))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const deB64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

  async function abonner() {
    const cle = clePublique(), sw = await navigator.serviceWorker.ready;
    abonnement = await sw.pushManager.getSubscription();
    const ancienne = abonnement?.options?.applicationServerKey;
    if (abonnement && ancienne && b64(ancienne) !== cle) { await abonnement.unsubscribe(); abonnement = null; }
    abonnement ??= await sw.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: deB64(cle) });
  }

  // Écrit (ou corrige) l'inscription dans la base si elle a changé.
  function inscrire() {
    if (!appareil.actif || !abonnement || Foyer.etat !== 'ok') return;
    const j = abonnement.toJSON();
    const fiche = { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, uid: Foyer.uid, seuil: donnees.reglages.seuil };
    const connue = Foyer.lire('abonnes', appareil.id);
    if (!connue || stable(connue) !== stable(fiche)) Foyer.noter({ ['abonnes/' + appareil.id]: fiche });
  }

  async function basculer() {
    if (appareil.actif) { desactiver(); return; }
    occupe = true; erreurNotif = ''; afficher();
    try {
      // La demande doit partir directement du toucher, sinon l'iPhone la refuse.
      if (await Notification.requestPermission() !== 'granted') return;
      await abonner();
      appareil.actif = true; verifie = true;
      memoriser(); inscrire();
      toast('Notifications activées sur ce téléphone.');
    } catch (e) {
      console.error(e);
      erreurNotif = 'L\'activation a échoué. Vérifiez la connexion, puis réessayez.';
    } finally { occupe = false; afficher(); }
  }

  function desactiver() {
    if (!appareil.actif) return;
    appareil.actif = false; memoriser();
    Foyer.noter({ ['abonnes/' + appareil.id]: null });
    const a = abonnement; abonnement = null;
    (a ? a.unsubscribe() : navigator.serviceWorker.ready.then(sw => sw.pushManager.getSubscription()).then(s => s?.unsubscribe())).catch(() => {});
    afficher();
  }

  // À chaque ouverture : l'iPhone peut avoir renouvelé ou supprimé l'abonnement.
  async function verifier() {
    verifie = true;
    try { await abonner(); inscrire(); } catch (e) { console.error(e); verifie = false; }
  }

  function afficher() {
    const pret = Foyer.lie && !!clePublique();
    const refuse = possible && Notification.permission === 'denied';
    $('notif-etat').textContent = erreurNotif
      || (!possible ? 'Ouvrez l\'appli depuis son icône sur l\'écran d\'accueil. Il faut iOS 16.4 ou plus récent.'
        : refuse ? 'Notifications refusées. Autorisez-les dans Réglages > Notifications > Stock.'
          : !Foyer.lie ? 'Connectez-vous d\'abord à un compte, ci-dessus.'
            : appareil.actif ? 'Activées sur ce téléphone.'
              : !pret ? (Foyer.etat === 'ok' ? 'Les notifications ne sont pas encore disponibles.' : 'En attente de connexion…')
                : 'Désactivées sur ce téléphone.');
    $('btn-notif').textContent = occupe ? 'Activation…' : appareil.actif ? 'Désactiver les notifications' : 'Activer les notifications';
    $('btn-notif').disabled = occupe;
    $('btn-notif').hidden = !appareil.actif && (!possible || refuse || !pret);
    if (appareil.actif && !verifie && Foyer.etat === 'ok' && pret && possible && Notification.permission === 'granted') verifier();
    else inscrire(); // après un changement de foyer ou de délai
  }

  return { afficher, basculer, desactiver, inscrire, get id() { return appareil.id; } };
})();
