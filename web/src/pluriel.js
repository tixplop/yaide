/** « 3 fichiers », « 1 fichier » : le nombre, puis le mot au pluriel au-delà de 1. */
export const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? "s" : ""}`;
