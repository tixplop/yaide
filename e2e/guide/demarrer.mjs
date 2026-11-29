// Captures du chapitre 1 « Démarrer et se connecter » (REQ-217, DEC-135). Chaque scénario rend, nom de capture → fichier écrit.
export const noms = ["connexion", "barre-titre", "barre-etat"];

export async function jouer({ page, yaide, ecrire }) {
  await page.goto(yaide.origine + "/");
  await page.getByLabel("Mot de passe").waitFor();
  await ecrire("connexion", page.locator(".connexion-form"));
  await page.getByLabel("Mot de passe").fill("mdp");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Nouveau shell" }).waitFor();
  await ecrire("barre-titre", page.locator(".ya-titlebar-actions"));
  await ecrire("barre-etat", page.locator("footer"));
}
