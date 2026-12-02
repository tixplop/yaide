// C-002 `raccourci` : module à part, `champ.js` ne lit aucune touche (le reste des champs a le clavier natif).
const NOMS_TOUCHES = { " ": "Espace", ArrowUp: "Haut", ArrowDown: "Bas", ArrowLeft: "Gauche", ArrowRight: "Droite", Backspace: "Retour", Delete: "Suppr", Home: "Début", End: "Fin", Escape: "Échap", Enter: "Entrée" };
const MODIFICATEURS = ["Control", "Shift", "Alt", "Meta", "AltGraph"];
const ETATS_RACCOURCI = ["neutre", "conflit", "refus"];

/** Texte d'une combinaison de touches (« Ctrl+Maj+R »), ou null si l'événement n'est qu'un modificateur (Ctrl, Maj, Alt, Cmd seuls). */
export function texteCombinaison(e) {
  if (MODIFICATEURS.includes(e.key)) return null;
  // Le caractère tapé (AZERTY : Ctrl+A reste « Ctrl+A ») ; la position physique seulement si ce n'est pas une lettre ou un chiffre ASCII (Maj+chiffre, Alt sur macOS).
  const code = /^(?:Key|Digit)(.)$/.exec(e.code ?? "");
  const ascii = /^[a-zA-Z0-9]$/.test(e.key);
  const touche = ascii ? e.key.toUpperCase() : code ? code[1] : (NOMS_TOUCHES[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key));
  return [e.ctrlKey && "Ctrl", e.shiftKey && "Maj", e.altKey && "Alt", e.metaKey && "Cmd", touche].filter(Boolean).join("+");
}

// C-002, `raccourci` (V-021, REQ-234) : un `input` en lecture seule qui lit chaque `keydown` (Tab compris), puis, dessous, le message `role="status"`.
// Entrée → `surValider(texte)` (rend false pour refuser : l'attente continue), Échap et perte du focus → `surAnnuler()`, une combinaison → `surCombinaison(texte, evenement)`.
// `racine.saisie` est l'`input` ; `racine.maj({ valeur, message, etat })` change la combinaison affichée et le message (`etat` : neutre, conflit, refus).
export function champRaccourci({ libelle, valeur, message = "", etat = "neutre", surCombinaison, surValider, surAnnuler, n }) {
  if (typeof surValider !== "function" || typeof surAnnuler !== "function") throw new Error("champ : raccourci demande surValider et surAnnuler");
  const racine = document.createElement("div");
  racine.className = "champ ya-raccourci";
  const label = document.createElement("label");
  label.className = "champ-libelle masque";
  label.htmlFor = `champ-${n}`;
  label.textContent = libelle;
  const saisie = document.createElement("input");
  saisie.type = "text";
  saisie.readOnly = true;
  saisie.id = `champ-${n}`;
  saisie.className = "ya-input ya-raccourci-saisie";
  saisie.spellcheck = false;
  saisie.setAttribute("autocomplete", "off");
  saisie.value = valeur;
  const dit = document.createElement("div");
  dit.id = `champ-${n}-message`;
  dit.setAttribute("role", "status");
  saisie.setAttribute("aria-describedby", dit.id);
  racine.append(label, saisie, dit);
  racine.saisie = saisie;
  racine.maj = ({ valeur: v, message: m, etat: e }) => {
    if (e !== undefined && !ETATS_RACCOURCI.includes(e)) throw new Error(`champ : etat inconnu « ${e} »`);
    if (v !== undefined) saisie.value = v;
    if (m !== undefined) dit.textContent = m;
    if (e !== undefined) {
      dit.className = `ya-raccourci-message ya-raccourci-${e}`;
      if (e === "refus") saisie.setAttribute("aria-invalid", "true");
      else saisie.removeAttribute("aria-invalid");
    }
  };
  racine.maj({ message, etat });
  let fini = false;
  const finir = (f) => {
    if (fini) return;
    fini = true;
    f();
  };
  saisie.addEventListener("keydown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    // Un refus (`surValider` rend false) laisse l'attente en cours.
    if (e.key === "Enter") {
      if (!fini && surValider(saisie.value) !== false) fini = true;
      return;
    }
    if (e.key === "Escape") return finir(surAnnuler);
    const texte = texteCombinaison(e);
    if (texte === null) return;
    saisie.value = texte;
    surCombinaison?.(texte, e);
  });
  saisie.addEventListener("blur", () => finir(surAnnuler));
  return racine;
}
