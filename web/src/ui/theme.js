const CLE = "yaide-theme";

export function themeCourant() {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

export function changerTheme(theme) {
  if (theme !== "dark" && theme !== "light") throw new Error(`thème inconnu : ${theme}`);
  localStorage.setItem(CLE, theme);
  document.documentElement.setAttribute("data-theme", theme);
  document.dispatchEvent(new CustomEvent("yaide-theme", { detail: theme }));
}

// Un thème propre à une zone (REQ-143, REQ-158, REQ-248, REQ-249) : `"light"`, `"dark"`, ou `null` tant qu'aucun choix n'est fait.
function themePropre(nom) {
  const cle = `yaide-theme-${nom}`;
  const lire = () => {
    const v = localStorage.getItem(cle);
    return v === "light" || v === "dark" ? v : null;
  };
  const changer = (theme) => {
    if (theme !== "dark" && theme !== "light") throw new Error(`thème inconnu : ${theme}`);
    localStorage.setItem(cle, theme);
    document.dispatchEvent(new CustomEvent(cle, { detail: theme }));
  };
  return [lire, changer];
}

export const [themeTableur, changerThemeTableur] = themePropre("tableur");
export const [themeWhiteboard, changerThemeWhiteboard] = themePropre("whiteboard");
export const [themeClaude, changerThemeClaude] = themePropre("claude");
export const [themeShells, changerThemeShells] = themePropre("shells");
