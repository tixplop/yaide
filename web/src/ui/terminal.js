import { Terminal } from "@xterm/xterm";
import { Base64, ClipboardAddon } from "@xterm/addon-clipboard";
import "@xterm/xterm/css/xterm.css";
import { indication } from "./indication.js";
import { estMac } from "../references.js";

// Tableau ANSI du design system : noir, rouge, vert, jaune, bleu, magenta, cyan, blanc (puis version vive).
const ANSI = {
  black: "--bg-400",
  red: "--git-deleted",
  green: "--git-added",
  yellow: "--git-modified",
  blue: "--accent-fg",
  magenta: "--git-conflict",
  cyan: "--git-untracked",
  white: "--ink-muted",
  brightBlack: "--ink-faint",
  brightRed: "--syn-string",
  brightGreen: "--syn-number",
  brightYellow: "--syn-function",
  brightBlue: "--syn-variable",
  brightMagenta: "--syn-control",
  brightCyan: "--syn-type",
  brightWhite: "--ink",
};

// xterm.js ne lit pas les variables CSS : on lui donne leurs valeurs calculées.
function themeDepuisTokens(element = document.documentElement) {
  const style = getComputedStyle(element);
  const v = (token) => style.getPropertyValue(token).trim();
  const theme = { background: v("--bg-000"), foreground: v("--ink"), cursor: v("--accent-fg"), cursorAccent: v("--bg-000"), selectionBackground: v("--selection") };
  for (const [nom, token] of Object.entries(ANSI)) theme[nom] = v(token);
  return theme;
}

const POLICE = '12.5px "JetBrains Mono"';

const CTRL_MAJ_F = (e) => e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === "f";

export function terminal({ flux, connecte = true, nom, arrete, surTaille, theme, codesClaude = false } = {}) {
  if (!flux) throw new Error("terminal : flux requis");
  if (!nom) throw new Error("terminal : nom requis");
  const racine = document.createElement("div");
  racine.className = "terminal";
  const attente = indication({ texte: "(en attente de la connexion)" });
  attente.classList.add("terminal-attente");
  const zone = document.createElement("div");
  zone.className = "terminal-zone";
  zone.setAttribute("aria-label", nom);
  racine.append(attente, zone);
  // Thème propre (REQ-248, REQ-249) : les tokens de la zone sont ceux du thème choisi, `<html>` ne change pas.
  const poserTheme = (t) => {
    if (t === "dark" || t === "light") {
      racine.dataset.theme = t;
      racine.style.colorScheme = t;
    } else {
      delete racine.dataset.theme;
      racine.style.colorScheme = "";
    }
  };
  if (theme !== undefined && theme !== "dark" && theme !== "light") throw new Error(`terminal : theme inconnu « ${theme} »`);
  poserTheme(theme);
  // Avec un thème propre, les valeurs calculées se lisent sur la racine ; à la création elle n'est pas encore dans le document : une sonde de même thème en tient lieu.
  const themeXterm = () => {
    if (!racine.dataset.theme) return themeDepuisTokens();
    if (racine.isConnected) return themeDepuisTokens(racine);
    const sonde = document.createElement("div");
    sonde.dataset.theme = racine.dataset.theme;
    document.body.append(sonde);
    try {
      return themeDepuisTokens(sonde);
    } finally {
      sonde.remove();
    }
  };

  const term = new Terminal({
    cursorBlink: false,
    cursorStyle: "block",
    theme: themeXterm(),
    fontFamily: getComputedStyle(document.documentElement).getPropertyValue("--font-mono").trim(),
    fontSize: 12.5,
    lineHeight: 1,
  });
  // Copie demandée par un programme (OSC 52, REQ-246) : écriture seule, jamais pendant le rejeu de l'affichage récent.
  let rejeu = false;
  const fournisseur = {
    writeText: async (cible, texte) => {
      if (rejeu || (cible !== "c" && cible !== "")) return;
      try {
        await navigator.clipboard.writeText(texte);
      } catch {
        // Écriture refusée par le navigateur : rien ne s'affiche.
      }
    },
  };
  term.loadAddon(new ClipboardAddon(new Base64(), fournisseur));
  // Enregistré après l'addon, donc appelé avant lui : une demande de lecture (`?`) s'arrête ici.
  term.parser.registerOscHandler(52, (d) => d.split(";")[1] === "?");
  term.open(zone);
  // Ctrl+Maj+F reste à l'application : xterm ne le traite pas, il remonte jusqu'au document.
  // Hors macOS, Ctrl+C avec sélection et Ctrl+V vont au navigateur (événements copy et paste, que xterm traite).
  term.attachCustomKeyEventHandler((e) => {
    if (CTRL_MAJ_F(e)) return false;
    // Session Claude (REQ-278) : Maj+Entrée envoie Ctrl+J (nouvelle ligne), Ctrl+Retour arrière envoie Alt+Retour arrière (supprime le mot).
    if (codesClaude && e.type === "keydown" && !e.altKey && !e.metaKey) {
      const code = e.key === "Enter" && e.shiftKey && !e.ctrlKey ? "\n" : e.key === "Backspace" && e.ctrlKey && !e.shiftKey ? "\x1b\x7f" : null;
      if (code) {
        e.preventDefault();
        flux.send(code);
        return false;
      }
    }
    if (e.type === "keydown" && e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && !estMac()) {
      const touche = e.key.toLowerCase();
      if (touche === "v" || (touche === "c" && term.hasSelection())) return false;
    }
    return true;
  });
  // Session Claude (REQ-285) : une image seule collée envoie Ctrl+V, Claude Code lit alors lui-même l'image du presse-papiers.
  // En capture, avant xterm : sinon il enverrait un collage vide entre crochets.
  if (codesClaude && !estMac()) {
    zone.addEventListener(
      "paste",
      (e) => {
        const presse = e.clipboardData;
        if (!presse || presse.getData("text/plain") || ![...(presse.items ?? [])].some((i) => i.type.startsWith("image/"))) return;
        e.preventDefault();
        e.stopPropagation();
        if (!fini) flux.send("\x16");
      },
      true,
    );
  }
  // Shells (REQ-289, DEC-178) : glisser sélectionne même quand un programme capture la souris ; un clic simple sans sélection lui est renvoyé au relâchement.
  let ecouteHaut = null;
  if (!codesClaude) {
    const service = term._core._selectionService;
    const original = service.shouldForceSelection.bind(service);
    const capturee = () => term.modes.mouseTrackingMode !== "none";
    const sansTouche = (e) => !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey;
    let renvoi = false;
    let appui = null;
    service.shouldForceSelection = (e) => (e.button === 0 && sansTouche(e) && !renvoi) || original(e);
    zone.addEventListener(
      "mousedown",
      (e) => {
        if (renvoi) return;
        appui = e.button === 0 && sansTouche(e) && e.detail === 1 && capturee() ? e : null;
      },
      true,
    );
    ecouteHaut = (e) => {
      if (e.button !== 0 || !appui) return;
      const { target, clientX, clientY } = appui;
      appui = null;
      if (term.hasSelection() || !capturee()) return;
      renvoi = true;
      try {
        const init = { bubbles: true, cancelable: true, view: window, button: 0, detail: 1, clientX, clientY };
        target.dispatchEvent(new MouseEvent("mousedown", { ...init, buttons: 1 }));
        target.dispatchEvent(new MouseEvent("mouseup", { ...init, buttons: 0 }));
      } finally {
        renvoi = false;
      }
    };
    window.addEventListener("mouseup", ecouteHaut);
    // Un mouvement sans bouton effacerait la sélection : le programme ne le reçoit pas tant qu'elle existe.
    zone.addEventListener("mousemove", (e) => {
      if (e.buttons === 0 && capturee() && term.hasSelection()) e.stopPropagation();
    }, true);
  }
  flux.binaryType = "arraybuffer";
  term.onData((d) => flux.send(d));
  flux.addEventListener("message", (e) => {
    const donnees = typeof e.data === "string" ? e.data : new Uint8Array(e.data);
    if (rejeu) term.write(donnees, () => (rejeu = false));
    else term.write(donnees);
  });

  // Sans module d'ajustement : la taille d'une cellule se déduit de l'écran de xterm.
  let policePrete = !document.fonts?.load;
  function ajuster() {
    if (!policePrete) return;
    if (!zone.clientWidth || !zone.clientHeight) return;
    // La cellule vient de xterm, comme dans son module d'ajustement : `.xterm-screen` garde l'ancienne taille tant que le rendu est en pause.
    const { width: largeur, height: hauteur } = term._core._renderService.dimensions.css.cell;
    if (!largeur || !hauteur) return;
    const defilement = zone.querySelector(".xterm-viewport");
    const barre = defilement ? defilement.offsetWidth - defilement.clientWidth : 0;
    const colonnes = Math.max(2, Math.floor((zone.clientWidth - barre) / largeur));
    const lignes = Math.max(1, Math.floor(zone.clientHeight / hauteur));
    if (colonnes !== term.cols || lignes !== term.rows) term.resize(colonnes, lignes);
  }
  term.onResize(({ cols, rows }) => surTaille?.(cols, rows));
  // Au plus un ajustement toutes les 100 ms pendant un glissé, plus un dernier à la fin.
  let attend = null;
  let reste = false;
  function limiter() {
    if (attend) {
      reste = true;
      return;
    }
    racine.ajuster();
    attend = setTimeout(() => {
      attend = null;
      if (reste) {
        reste = false;
        limiter();
      }
    }, 100);
  }
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(limiter).observe(zone);
  // La police se charge après coup : la première mesure l'attend, et une arrivée tardive en provoque une autre.
  // jsdom n'a pas document.fonts.
  const policeArrivee = () => racine.ajuster();
  if (!policePrete) {
    const prete = () => {
      policePrete = true;
      racine.ajuster();
    };
    document.fonts.load(POLICE).then(prete, prete);
    document.fonts.addEventListener?.("loadingdone", policeArrivee);
  }
  const suivreTheme = () => {
    term.options.theme = themeXterm();
  };
  document.addEventListener("yaide-theme", suivreTheme);

  racine.term = term;
  racine.definirTheme = (t) => {
    if (t !== undefined && t !== "dark" && t !== "light") throw new Error(`terminal : theme inconnu « ${t} »`);
    poserTheme(t);
    suivreTheme();
  };
  racine.ajuster = ajuster;
  // À l'ouverture d'une connexion : le prochain message est l'affichage récent, il ne copie rien.
  racine.attendreRejeu = () => {
    rejeu = true;
  };
  racine.focus = () => term.focus();
  // Session terminée : l'affichage reste, la saisie et le curseur disparaissent, et une reconnexion ne les rend pas.
  let fini = false;
  racine.definirConnecte = (oui) => {
    attente.hidden = oui || fini;
    term.options.disableStdin = fini || !oui;
  };
  racine.definirArrete = () => {
    fini = true;
    attente.hidden = true;
    term.options.disableStdin = true;
    zone.classList.add("terminal-arrete");
    term.write("\x1b[?25l");
  };
  racine.detruire = () => {
    clearTimeout(attend);
    if (ecouteHaut) window.removeEventListener("mouseup", ecouteHaut);
    document.removeEventListener("yaide-theme", suivreTheme);
    document.fonts?.removeEventListener?.("loadingdone", policeArrivee);
    term.dispose();
  };
  racine.definirConnecte(connecte);
  if (arrete) racine.definirArrete();
  return racine;
}
