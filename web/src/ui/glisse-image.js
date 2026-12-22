// Le chemin de l'image que l'arborescence est en train de glisser, ou `null` (REQ-294). La liste l'écrit, le whiteboard le lit : `dataTransfer` ne se lit pas pendant `dragover`, et un glissé venu d'ailleurs ne passe pas par ici.
let chemin = null;

/** `ligne` : la seule ligne de fichier ou de dossier à déplacer, ou `null`. */
export function poserImageGlissee(ligne) {
  chemin = ligne && !ligne.enfants && /\.(png|jpe?g|gif|webp)$/i.test(ligne.id) ? ligne.id : null;
}

export const imageGlissee = () => chemin;
