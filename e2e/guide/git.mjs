// Captures du chapitre 12 « Git et les worktrees » (REQ-217, DEC-135). Le worktree est créé puis retiré par le scénario.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { clipHaut, ecrireFichier } from "./commun.mjs";

export const noms = ["git-panneau", "git-diff", "git-worktree", "git-historique"];

export async function jouer({ page, yaide, ecrire, ouvrir }) {
  const git = (...args) => spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=t@example.org", ...args], { cwd: yaide.dossier });
  const essai = path.join(path.dirname(yaide.dossier), "essai");
  const branche = git("branch", "--show-current").stdout.toString().trim();
  git("branch", "-M", "main");
  const depart = git("rev-parse", "HEAD").stdout.toString().trim();
  git("worktree", "add", essai, "-b", "essai");
  ecrireFichier(yaide, "README.md", "# Titre\n\nDu texte.\n\nUne ligne ajoutée.\n");
  ecrireFichier(yaide, "src/outils.rs", "pub fn double(n: i32) -> i32 {\n    n * 2\n}\n");
  try {
    await ouvrir();
    await page.getByRole("tab", { name: "Git" }).click();
    const liste = page.getByRole("listbox", { name: "Changements" });
    await liste.getByRole("option").nth(1).waitFor();
    await page.getByRole("combobox", { name: "Worktree" }).waitFor();
    const panneau = page.locator(".cadre-panneau");
    await ecrire("git-panneau", { clip: await clipHaut(panneau, 330) });
    await liste.getByRole("option", { name: /^README\.md/ }).click();
    const diff = page.getByLabel("Diff README.md");
    await diff.waitFor();
    await ecrire("git-diff", diff);
    await page.getByRole("tab", { name: "Fichiers" }).click();
    await page.getByRole("combobox", { name: "Worktree" }).selectOption({ label: "essai (essai)" });
    await page.locator(".fichiers-entete > span").first().getByText("essai").waitFor();
    await ecrire("git-worktree", { clip: await clipHaut(panneau, 200) });
    // Historique : un tag sur le départ, une branche `fonction` d'un commit, `main` d'un commit de plus.
    git("tag", "v1", depart);
    git("checkout", "-q", "-b", "fonction");
    git("commit", "-q", "--allow-empty", "-m", "Ajoute la fonction double");
    git("checkout", "-q", "main");
    git("commit", "-q", "--allow-empty", "-m", "Corrige le titre du README");
    await page.getByRole("combobox", { name: "Worktree" }).selectOption({ index: 0 });
    await page.getByRole("tab", { name: "Git" }).click();
    const historique = page.getByRole("listbox", { name: "Historique" });
    await historique.getByRole("option", { name: /^Ajoute la fonction double/ }).waitFor();
    await historique.getByRole("option", { name: /^Corrige le titre du README/ }).waitFor();
    await ecrire("git-historique", page.locator(".git-historique"));
  } finally {
    git("checkout", "-q", "main");
    git("reset", "-q", "--hard", depart);
    git("branch", "-D", "fonction");
    git("tag", "-d", "v1");
    fs.rmSync(path.join(yaide.dossier, "src/outils.rs"), { force: true });
    git("worktree", "remove", "--force", essai);
    git("branch", "-D", "essai");
    git("branch", "-M", branche);
  }
}
