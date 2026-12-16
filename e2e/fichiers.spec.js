import { test, expect } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { depotExemple, lancerYaide, ouvrirYaide, nomLigne, ouvrirPourEcrire, saisir, survoler, lacher, retarder } from "./aides.js";

let yaide;
test.afterEach(async () => {
  await yaide?.arreter();
});

/** Dépôt d'exemple avec un dossier ignoré, un binaire, un gros fichier et quelques fichiers à gérer. */
async function demarrer() {
  const dossier = depotExemple();
  fs.writeFileSync(path.join(dossier, ".gitignore"), "target/\n");
  fs.mkdirSync(path.join(dossier, "target"));
  fs.writeFileSync(path.join(dossier, "target", "out.txt"), "x");
  fs.mkdirSync(path.join(dossier, "Zeta"));
  fs.writeFileSync(path.join(dossier, "Zeta", "z.txt"), "z");
  fs.writeFileSync(path.join(dossier, "notes.txt"), "notes");
  fs.writeFileSync(path.join(dossier, "a.txt"), "a");
  fs.writeFileSync(path.join(dossier, "b.txt"), "b");
  fs.writeFileSync(path.join(dossier, "notes.bin"), Buffer.from([1, 0, 2]));
  fs.writeFileSync(path.join(dossier, "gros.log"), Buffer.alloc(5 * 1024 * 1024 + 1, 97));
  yaide = await lancerYaide({ shell: "/bin/sh", dossier });
  return dossier;
}
const arbre = (page) => page.getByRole("tree", { name: "Fichiers" });
const ligne = (page, nom) => arbre(page).getByRole("treeitem", { name: nomLigne(nom) });
const ouvrir = async (page, avecShell = false) => {
  const dossier = await demarrer();
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: avecShell });
  await expect(arbre(page)).toBeVisible();
  // état git lu : le menu de l'arbre a « Indexer »
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  return dossier;
};

test("REQ007_AC1_AC2_AC3_AC5_AC6_AC8_REQ008_AC5_REQ009_AC5_REQ034_AC1_AC4_AC14_AC16_arbre_ignores_clavier_boutons_binaire_menu_et_focus", async ({ page }) => {
  await ouvrir(page);
  await test.step("REQ007_AC1_et_AC3_et_AC8_arbre_deplie_et_replie_dossiers_d_abord_sans_git", async () => {
    const noms = await arbre(page).getByRole("treeitem").evaluateAll((l) => l.map((e) => e.querySelector(".liste-libelle").textContent));
    expect(noms).toEqual(["src", "target", "Zeta", ".gitignore", "a.txt", "b.txt", "gros.log", "notes.bin", "notes.txt", "README.md"]);
    await expect(ligne(page, "main.rs")).toHaveCount(0);
    await ligne(page, "src").click();
    await expect(ligne(page, "src")).toHaveAttribute("aria-expanded", "true");
    await expect(ligne(page, "main.rs")).toBeVisible();
    await ligne(page, "src").click();
    await expect(ligne(page, "main.rs")).toHaveCount(0);
  });
  await page.reload();
  await expect(arbre(page)).toBeVisible();
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  await test.step("REQ007_AC2_et_AC6_dossier_ignore_grise_en_italique_avec_nom_accessible", async () => {
    const cible = page.getByRole("treeitem", { name: "target, ignoré par git" });
    await expect(cible).toBeVisible();
    await expect(cible).toHaveCSS("font-style", "italic");
    await expect(cible).toHaveClass(/liste-attenuee/);
    await cible.click();
    const contenu = page.getByRole("treeitem", { name: "out.txt, ignoré par git" });
    await expect(contenu).toBeVisible();
    await expect(contenu).toHaveCSS("font-style", "italic");
    await expect(contenu).toHaveClass(/liste-attenuee/);
    await expect(ligne(page, "src")).not.toHaveClass(/liste-attenuee/);
    await expect(ligne(page, "src")).toHaveCSS("font-style", "normal");
  });
  await page.reload();
  await expect(arbre(page)).toBeVisible();
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  await test.step("REQ007_AC5_roles_clavier_et_un_seul_arret_de_tabulation", async () => {
    await expect(arbre(page)).toHaveAttribute("role", "tree");
    await expect(ligne(page, "src")).toHaveAttribute("aria-expanded", "false");
    await expect(ligne(page, "a.txt")).not.toHaveAttribute("aria-expanded");
    expect(await arbre(page).locator("[role=treeitem][tabindex='0']").count()).toBe(1);
    await ligne(page, "src").focus();
    await page.keyboard.press("ArrowRight");
    await expect(ligne(page, "src")).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("ArrowDown");
    await expect(ligne(page, "main.rs")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(ligne(page, "src")).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await expect(ligne(page, "src")).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("treeitem", { name: "target, ignoré par git" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(ligne(page, "src")).toHaveAttribute("aria-expanded", "true");
    await ligne(page, "notes.bin").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "notes.bin est un fichier binaire." })).toBeVisible();
  });
  await page.reload();
  await expect(arbre(page)).toBeVisible();
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  await test.step("REQ009_AC5_boutons_du_panneau_et_etat_sans_selection", async () => {
    for (const nom of ["Nouveau fichier", "Nouveau dossier", "Renommer", "Supprimer", "Copier", "Coller"]) await expect(page.getByRole("button", { name: nom })).toBeVisible();
    await expect(page.getByRole("button", { name: "Renommer" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Supprimer" })).toBeDisabled();
    await ligne(page, "a.txt").click();
    await expect(page.getByRole("button", { name: "Renommer" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Supprimer" })).toBeEnabled();
  });
  await page.reload();
  await expect(arbre(page)).toBeVisible();
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  await test.step("REQ008_AC5_messages_pour_un_binaire_et_un_gros_fichier", async () => {
    await ligne(page, "notes.bin").click();
    const alerte = page.getByRole("alert").filter({ hasText: "notes.bin est un fichier binaire. Yaide ne l'ouvre pas." });
    await expect(alerte).toBeVisible();
    await ligne(page, "gros.log").click();
    const alerteGros = page.getByRole("alert").filter({ hasText: "gros.log dépasse 5 Mo. Yaide ne l'ouvre pas." });
    await expect(alerteGros).toBeVisible();
    await alerteGros.getByRole("button", { name: "Fermer", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "gros.log" })).toHaveCount(0);
  });
  await page.reload();
  await expect(arbre(page)).toBeVisible();
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  await test.step("REQ034_AC1_AC14_clic_droit_sur_une_ligne_ouvre_le_menu_sans_ouvrir_ni_deplier", async () => {
    await expect(ligne(page, "README.md")).toHaveAttribute("aria-haspopup", "menu");
    await ligne(page, "README.md").click({ button: "right" });
    const m = menu(page, "Actions sur README.md");
    await expect(m).toBeVisible();
    await expect(m.getByRole("menuitem")).toHaveText(["Nouveau…", "CopierCtrl+C", "CollerCtrl+V", "RenommerF2", "SupprimerSuppr", "Indexer", "Commit", "Ajouter à la base de connaissance…", "Mettre à jour dans la base de connaissance", "Soumettre à un agent…"]);
    await expect(m.getByRole("menuitem", { name: "Renommer", exact: true })).toBeVisible();
    await expect(m.getByRole("separator")).toHaveCount(4);
    await expect(ligne(page, "README.md")).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab", { name: "README.md" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await ligne(page, "src").click({ button: "right" });
    await expect(menu(page, "Actions sur src/")).toBeVisible();
    await expect(ligne(page, "src")).toHaveAttribute("aria-expanded", "false");
  });
  await page.reload();
  await expect(arbre(page)).toBeVisible();
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  await test.step("REQ034_AC4_renommer_et_supprimer_ouvrent_les_dialogues_de_la_ligne", async () => {
    await ligne(page, "a.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Renommer" }).click();
    await expect(page.getByLabel("Nouveau chemin")).toHaveValue("a.txt");
    await page.keyboard.press("Escape");
    await ligne(page, "b.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Supprimer" }).click();
    await expect(page.getByRole("dialog", { name: "Supprimer b.txt ?" })).toBeVisible();
  });
  await page.reload();
  await expect(arbre(page)).toBeVisible();
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  await test.step("REQ034_AC16_echap_rend_le_focus_a_la_ligne_et_un_clic_ailleurs_n_ouvre_pas_le_fichier", async () => {
    await ligne(page, "a.txt").click({ button: "right" });
    await page.keyboard.press("Escape");
    await expect(ligne(page, "a.txt")).toBeFocused();
    await ligne(page, "a.txt").click({ button: "right" });
    await ligne(page, "README.md").click({ position: { x: 5, y: 5 } });
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "README.md" })).toHaveCount(0);
    await ligne(page, "a.txt").click({ button: "right" });
    await ligne(page, "b.txt").click({ button: "right", position: { x: 5, y: 5 } });
    await expect(page.getByRole("menu")).toHaveCount(1);
    await expect(menu(page, "Actions sur b.txt")).toBeVisible();
  });
});

test("REQ007_AC4_REQ034_AC9_groupe_hors_depot_git", async ({ page }) => {
  const dossier = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "plat-"));
  fs.mkdirSync(path.join(dossier, "projet"));
  fs.writeFileSync(path.join(dossier, "projet", "target"), "x");
  fs.writeFileSync(path.join(dossier, "projet", ".gitignore"), "target\n");
  fs.writeFileSync(path.join(dossier, "projet", "a.txt"), "a");
  yaide = await lancerYaide({ shell: "/bin/sh", dossier: path.join(dossier, "projet") });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await test.step("REQ007_AC4_hors_depot_git_rien_n_est_grise", async () => {
    await expect(ligne(page, "target")).toBeVisible();
    await expect(arbre(page).locator(".liste-attenuee")).toHaveCount(0);
  });
  await test.step("REQ034_AC9_hors_depot_ni_indexer_ni_commit", async () => {
    await ligne(page, "a.txt").click({ button: "right" });
    const m = menu(page, "Actions sur a.txt");
    await expect(m.getByRole("menuitem")).toHaveText(["Nouveau…", "CopierCtrl+C", "CollerCtrl+V", "RenommerF2", "SupprimerSuppr", "Ajouter à la base de connaissance…", "Mettre à jour dans la base de connaissance", "Soumettre à un agent…"]);
    await expect(m.getByRole("separator")).toHaveCount(3);
    await page.keyboard.press("Escape");
    await clicVide(page);
    await expect(menu(page, "Actions sur le projet").getByRole("menuitem")).toHaveText(["Nouveau…", "CollerCtrl+V"]);
  });
});

test("REQ007_AC7_REQ010_REQ034_AC2_groupe_projet_vide_apres_la_derniere_suppression", async ({ page }) => {
  const dossier = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "vide-"));
  fs.mkdirSync(path.join(dossier, "projet"));
  yaide = await lancerYaide({ shell: "/bin/sh", dossier: path.join(dossier, "projet") });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await test.step("REQ007_AC7_projet_vide", async () => {
    await expect(page.getByText("Dossier vide.")).toBeVisible();
    await page.locator(".fichiers-arbre").getByRole("button", { name: "Nouveau fichier" }).click();
    await expect(page.getByRole("dialog", { name: "Nouveau fichier" })).toBeVisible();
    await page.keyboard.press("Escape");
  });
  await test.step("REQ034_AC2_projet_vide_le_menu_s_ouvre_sur_Dossier_vide", async () => {
    await page.getByText("Dossier vide.").click({ button: "right" });
    await expect(menu(page, "Actions sur le projet").getByRole("menuitem")).toHaveText(["Nouveau…", "CollerCtrl+V"]);
    await page.keyboard.press("Escape");
    await expect(menu(page, "Actions sur le projet")).toHaveCount(0);
  });
  await test.step("REQ010_apres_la_derniere_suppression_le_focus_va_sur_Fichier", async () => {
    fs.writeFileSync(path.join(dossier, "projet", "seul.txt"), "x");
    await expect(ligne(page, "seul.txt")).toBeVisible({ timeout: 15000 });
    await ligne(page, "seul.txt").click();
    await page.getByRole("button", { name: "Supprimer" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Supprimer" }).click();
    await expect(page.getByText("Dossier vide.")).toBeVisible();
    await expect(page.locator(".fichiers-entete").getByRole("button", { name: "Nouveau fichier" })).toBeFocused();
  });
});

test("REQ007_REQ009_AC1_AC2_AC3_groupe_relecture_au_clic_creer_renommer_et_deplacer", async ({ page }) => {
  const dossier = await ouvrir(page);
  await test.step("REQ009_AC1_creer_un_fichier_et_un_dossier_chemin_prérempli_avec_le_dossier_selectionne", async () => {
    await ligne(page, "src").click();
    await page.getByRole("button", { name: "Nouveau fichier" }).click();
    const dlg = page.getByRole("dialog", { name: "Nouveau fichier" });
    await expect(dlg.getByLabel("Chemin")).toHaveValue("src/");
    await expect(dlg.getByLabel("Chemin")).toBeFocused();
    await page.keyboard.type("neuf.rs");
    const lecture = page.waitForRequest((r) => r.method() === "GET" && decodeURIComponent(r.url()).endsWith("/api/fichier?chemin=src/neuf.rs"));
    await page.keyboard.press("Enter");
    await lecture;
    await expect(dlg).toHaveCount(0);
    await expect(ligne(page, "neuf.rs")).toBeVisible();
    expect(fs.existsSync(path.join(dossier, "src", "neuf.rs"))).toBe(true);

    await ligne(page, "a.txt").click();
    await page.getByRole("button", { name: "Nouveau dossier" }).click();
    const dlg2 = page.getByRole("dialog", { name: "Nouveau dossier" });
    await expect(dlg2.getByLabel("Chemin")).toHaveValue("");
    await page.keyboard.type("outils");
    await dlg2.getByRole("button", { name: "Créer" }).click();
    await expect(ligne(page, "outils")).toBeVisible();
    expect(fs.statSync(path.join(dossier, "outils")).isDirectory()).toBe(true);
  });
  await test.step("REQ009_AC2_renommer_et_AC3_deplacer", async () => {
    await ligne(page, "a.txt").click();
    await page.getByRole("button", { name: "Renommer" }).click();
    const dlg = page.getByRole("dialog", { name: "Renommer ou déplacer" });
    await dlg.getByLabel("Nouveau chemin").fill("c.txt");
    await dlg.getByRole("button", { name: "Valider" }).click();
    await expect(ligne(page, "c.txt")).toBeVisible();
    await expect(ligne(page, "a.txt")).toHaveCount(0);
    expect(fs.existsSync(path.join(dossier, "a.txt"))).toBe(false);
    expect(fs.existsSync(path.join(dossier, "c.txt"))).toBe(true);

    await ligne(page, "c.txt").focus();
    await page.keyboard.press("F2");
    await page.getByLabel("Nouveau chemin").fill("src/c.txt");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(ligne(page, "c.txt")).toBeVisible();
    expect(fs.existsSync(path.join(dossier, "src", "c.txt"))).toBe(true);
    expect(fs.existsSync(path.join(dossier, "c.txt"))).toBe(false);
  });
  await test.step("REQ007_la_relecture_au_clic_montre_ce_qui_est_cree_hors_de_yaide", async () => {
    // Les étapes d'avant ont laissé « src » déplié : on le replie pour repartir de l'état d'origine.
    await ligne(page, "src").click();
    await expect(ligne(page, "src")).toHaveAttribute("aria-expanded", "false");
    await ligne(page, "src").click();
    fs.writeFileSync(path.join(dossier, "src", "venu_du_shell.rs"), "");
    await ligne(page, "src").click();
    await ligne(page, "src").click();
    await expect(ligne(page, "venu_du_shell.rs")).toBeVisible();
  });
});

test("REQ009_AC4_AC6_AC7_REQ010_AC1_AC2_AC4_AC5_groupe_noms_pris_F2_erreurs_et_suppressions", async ({ page }) => {
  const dossier = await ouvrir(page);
  await test.step("REQ009_AC4_et_AC7_nom_deja_pris_le_dialogue_reste_ouvert", async () => {
    await ligne(page, "a.txt").focus();
    await page.keyboard.press("F2");
    const champ = page.getByLabel("Nouveau chemin");
    await champ.fill("b.txt");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Renommer ou déplacer" })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Ce nom est déjà pris. Choisissez-en un autre." })).toBeVisible();
    await expect(champ).toBeFocused();
    expect(fs.readFileSync(path.join(dossier, "b.txt"), "utf8")).toBe("b");
    expect(fs.existsSync(path.join(dossier, "a.txt"))).toBe(true);

    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Nouveau fichier" }).click();
    await page.getByLabel("Chemin").fill("notes.txt");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "Ce nom est déjà pris." })).toBeVisible();
    expect(fs.readFileSync(path.join(dossier, "notes.txt"), "utf8")).toBe("notes");
    await page.keyboard.press("Escape");
  });
  await test.step("REQ009_AC6_F2_champ_rempli_Echap_rend_le_focus_a_la_ligne", async () => {
    await ouvrirPourEcrire(page, "notes.txt");
    // Le clic ouvre le fichier : l'éditeur prend le focus à la fin de la lecture. Le rendre à la ligne avant, il le reprendrait.
    await expect(page.getByRole("textbox", { name: "Éditeur notes.txt" })).toBeFocused();
    await ligne(page, "notes.txt").focus();
    await page.keyboard.press("F2");
    const champ = page.getByLabel("Nouveau chemin");
    await expect(champ).toHaveValue("notes.txt");
    await expect(champ).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(ligne(page, "notes.txt")).toBeFocused();
  });
  await test.step("REQ009_erreurs_du_champ_vide_et_chemin_hors_projet", async () => {
    await page.getByRole("button", { name: "Nouveau fichier" }).click();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "Indiquez un chemin." })).toBeVisible();
    await page.getByLabel("Chemin").fill("../dehors.txt");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("alert").filter({ hasText: "Ce chemin sort du projet." })).toBeVisible();
    await page.keyboard.press("Escape");
  });
  await test.step("REQ010_AC2_et_AC4_annuler_et_Echap_ne_changent_rien", async () => {
    await ligne(page, "notes.txt").click();
    await page.getByRole("button", { name: "Supprimer" }).click();
    await page.getByRole("button", { name: "Annuler" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Supprimer" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(ligne(page, "notes.txt")).toBeVisible();
    expect(fs.existsSync(path.join(dossier, "notes.txt"))).toBe(true);
  });
  await test.step("REQ010_AC1_et_AC4_supprimer_un_fichier_apres_confirmation", async () => {
    await ligne(page, "notes.txt").focus();
    await page.keyboard.press("Delete");
    const dlg = page.getByRole("dialog", { name: "Supprimer notes.txt ?" });
    await expect(dlg.getByText("Cette action est définitive.")).toBeVisible();
    await expect(dlg.getByRole("button", { name: "Annuler" })).toBeFocused();
    await dlg.getByRole("button", { name: "Supprimer" }).click();
    await expect(ligne(page, "notes.txt")).toHaveCount(0);
    expect(fs.existsSync(path.join(dossier, "notes.txt"))).toBe(false);
    await expect(arbre(page).locator("[role=treeitem][tabindex='0']")).toBeFocused();
  });
  await test.step("REQ010_AC5_supprimer_un_dossier_et_son_contenu", async () => {
    await ligne(page, "src").click();
    await page.getByRole("button", { name: "Supprimer" }).click();
    const dlg = page.getByRole("dialog", { name: "Supprimer le dossier src/ ?" });
    await expect(dlg.getByText("Le dossier et tout son contenu seront effacés. Cette action est définitive.")).toBeVisible();
    await dlg.getByRole("button", { name: "Supprimer" }).click();
    await expect(ligne(page, "src")).toHaveCount(0);
    expect(fs.existsSync(path.join(dossier, "src"))).toBe(false);
  });
});

// ---- REQ-034 : menu de l'arborescence ----

const menu = (page, nom) => page.getByRole("menu", { name: nom });
const indexe = (dossier) => spawnSync("git", ["diff", "--cached", "--name-only"], { cwd: dossier, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
const vide = (page) => page.locator(".fichiers").evaluate((e) => {
  const r = e.getBoundingClientRect();
  return { x: r.left + 20, y: r.bottom - 5 };
});
const clicVide = async (page) => {
  const p = await vide(page);
  await page.mouse.click(p.x, p.y, { button: "right" });
};

test("REQ034_AC2_AC3_AC16_AC19_REQ049_AC2_AC9_AC12_menu_du_projet_nouveau_depuis_une_ligne_partie_vide_et_plage", async ({ page }) => {
  await ouvrir(page);
  await test.step("REQ034_AC2_AC19_partie_vide_menu_du_projet_sans_changer_la_selection_ni_remplir_le_chemin", async () => {
    await ligne(page, "src").click();
    await ouvrirPourEcrire(page, "main.rs");
    await expect(page.locator(".cm-content")).toBeFocused(); // la lecture du fichier est finie : elle ne prendra plus le focus au menu
    await clicVide(page);
    const m = menu(page, "Actions sur le projet");
    await expect(m.getByRole("menuitem")).toHaveText(["Nouveau…", "CollerCtrl+V", "Commit"]);
    await expect(m.getByRole("separator")).toHaveCount(2);
    await expect(ligne(page, "main.rs")).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Enter"); // « Nouveau… » ouvre le sous-menu
    await page.keyboard.press("Enter"); // « Nouveau fichier »
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByLabel("Chemin")).toHaveValue("");
  });
  await page.reload();
  await expect(arbre(page)).toBeVisible();
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  await test.step("REQ034_AC3_nouveau_fichier_depuis_une_ligne_remplit_le_dossier_visé", async () => {
    await ligne(page, "src").click();
    await ligne(page, "main.rs").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Nouveau…" }).click();
    await page.getByRole("menuitem", { name: "Nouveau fichier" }).click();
    await expect(page.getByLabel("Chemin")).toHaveValue("src/");
    await page.keyboard.press("Escape");
    await ligne(page, "a.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Nouveau…" }).click();
    await page.getByRole("menuitem", { name: "Nouveau dossier" }).click();
    await expect(page.getByLabel("Chemin")).toHaveValue("");
  });
  await page.reload();
  await expect(arbre(page)).toBeVisible();
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  await test.step("REQ034_AC16_depuis_la_partie_vide_le_panneau_ne_prend_pas_le_focus_et_il_revient", async () => {
    await ligne(page, "a.txt").focus();
    await clicVide(page);
    await page.keyboard.press("Escape");
    await expect(ligne(page, "a.txt")).toBeFocused();
  });
  await page.reload();
  await expect(arbre(page)).toBeVisible();
  await expect(page.locator(".ya-status-branche")).toBeVisible();
  await test.step("REQ049_AC2_AC9_AC12_plage_contour_et_aucun_texte_selectionne", async () => {
    await ligne(page, "a.txt").click();
    await ligne(page, "notes.txt").click({ modifiers: ["Shift"] });
    const choisies = arbre(page).locator("[aria-selected=true] .liste-libelle");
    await expect(choisies).toHaveText(["a.txt", "b.txt", "gros.log", "notes.bin", "notes.txt"]);
    expect(await page.evaluate(() => String(getSelection()))).toBe("");
    await expect(page.getByRole("tab", { name: "notes.txt" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Renommer" })).toBeDisabled();
    await expect(arbre(page).locator("[aria-selected=true] .liste-coche")).toHaveCount(5);
    // Ctrl+clic sur une ligne choisie : elle sort, garde le focus et son contour, pas le fond.
    await ligne(page, "b.txt").click({ modifiers: ["Control"] });
    const b = ligne(page, "b.txt");
    await expect(b).toHaveAttribute("aria-selected", "false");
    await expect(b).toBeFocused();
    await expect(b).toHaveCSS("outline-style", "solid");
    const fond = (l) => l.evaluate((e) => getComputedStyle(e).backgroundColor);
    expect(await fond(b)).not.toBe(await fond(ligne(page, "a.txt")));
    await expect(ligne(page, "a.txt")).not.toHaveCSS("outline-style", "solid");
  });
});

test("REQ034_AC16_clic_droit_sur_une_ligne_d_erreur_est_la_partie_vide_et_ne_prend_pas_le_focus", async ({ page }) => {
  const dossier = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), "noir-"));
  const projet = path.join(dossier, "p");
  fs.mkdirSync(path.join(projet, "noir"), { recursive: true });
  fs.writeFileSync(path.join(projet, "noir", "x"), "x");
  fs.writeFileSync(path.join(projet, "a.txt"), "a");
  fs.chmodSync(path.join(projet, "noir"), 0);
  try {
    yaide = await lancerYaide({ shell: "/bin/sh", dossier: projet });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await ligne(page, "a.txt").focus();
    await ligne(page, "noir").click();
    const erreur = page.getByRole("treeitem", { name: /Impossible de lire ce dossier/ });
    await expect(erreur).toBeVisible();
    await ligne(page, "a.txt").focus();
    await erreur.click({ button: "right" });
    await expect(menu(page, "Actions sur le projet")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("[role=treeitem]:not([data-chemin]):focus")).toHaveCount(0);
    await expect(ligne(page, "a.txt")).toBeFocused();
  } finally {
    fs.chmodSync(path.join(projet, "noir"), 0o755);
  }
});

test("REQ034_AC5_AC6_AC7_AC18_REQ039_AC1_groupe_indexer_refus_de_git_dossier_et_lettre", async ({ page }) => {
  const dossier = await ouvrir(page);
  await test.step("REQ034_AC7_AC18_indexer_un_fichier_ignore_montre_le_refus_de_git_et_l_index_reste", async () => {
    await page.getByRole("treeitem", { name: "target, ignoré par git" }).click();
    await page.getByRole("treeitem", { name: "out.txt, ignoré par git" }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Indexer" }).click();
    const alerte = page.getByRole("alert").filter({ hasText: "Git a refusé." });
    await expect(alerte).toBeVisible();
    await expect(alerte).toContainText("ignor");
    await expect(page.getByRole("treeitem", { name: "out.txt, ignoré par git" })).toBeFocused();
    expect(indexe(dossier)).toEqual([]);
  });
  await test.step("REQ034_AC5_AC6_AC18_indexer_un_fichier_puis_un_dossier_avec_message_et_focus", async () => {
    await ligne(page, "a.txt").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Indexer" }).click();
    await expect(page.getByRole("status").filter({ hasText: "a.txt est indexé." })).toBeVisible();
    await expect(page.getByRole("status").getByRole("button", { name: "Fermer" })).toBeVisible();
    await expect(ligne(page, "a.txt")).toBeFocused();
    expect(indexe(dossier)).toEqual(["a.txt"]);
    await ligne(page, "Zeta").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Indexer" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Zeta/ est indexé." })).toBeVisible();
    await expect(ligne(page, "Zeta")).toBeFocused();
    expect(indexe(dossier)).toEqual(["Zeta/z.txt", "a.txt"]);
  });
  await test.step("REQ039_AC1_indexer_depuis_le_menu_fait_passer_la_lettre_de_U_a_A", async () => {
    const avant = arbre(page).getByRole("treeitem", { name: "notes.txt, nouveau", exact: true });
    await expect(avant.locator(".liste-statut")).toHaveText("U");
    await avant.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Indexer" }).click();
    const apres = arbre(page).getByRole("treeitem", { name: "notes.txt, ajouté", exact: true });
    await expect(apres.locator(".liste-statut")).toHaveText("A");
  });
});

test("REQ034_P008_indexer_main_rs_modifie_refus_sur_target_puis_commit_depuis_le_vide", async ({ page }) => {
  const dossier = await ouvrir(page);
  fs.writeFileSync(path.join(dossier, "src", "main.rs"), "fn main() {}\n");
  await ligne(page, "src").click();
  await ligne(page, "main.rs").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Indexer" }).click();
  await expect(page.getByRole("status").filter({ hasText: "src/main.rs est indexé." })).toBeVisible();
  expect(indexe(dossier)).toEqual(["src/main.rs"]);
  await page.getByRole("treeitem", { name: "target, ignoré par git" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Indexer" }).click();
  const alerte = page.getByRole("alert").filter({ hasText: "Git a refusé." });
  await expect(alerte).toBeVisible();
  await expect(alerte).toContainText("ignor");
  expect(indexe(dossier)).toEqual(["src/main.rs"]);
  await clicVide(page);
  await page.getByRole("menuitem", { name: "Commit" }).click();
  await expect(page.getByRole("textbox", { name: "Message" })).toBeFocused();
  await expect(page.getByRole("listbox", { name: "Changements" }).getByRole("option", { name: "main.rs, modifié, indexé" })).toBeVisible();
  const log = spawnSync("git", ["log", "--oneline"], { cwd: dossier, encoding: "utf8" }).stdout.trim().split("\n");
  expect(log).toHaveLength(1);
  expect(indexe(dossier)).toEqual(["src/main.rs"]);
});

test("REQ034_AC12_REQ050_AC12_REQ009_AC9_AC10_groupe_avec_shell_menu_depot_et_en_tete", async ({ page }) => {
  const dossier = await ouvrir(page, true);
  await test.step("REQ034_la_partie_vide_remplit_la_hauteur_du_panneau", async () => {
    const r = await page.evaluate(() => {
      const f = document.querySelector(".fichiers-arbre").getBoundingClientRect();
      const p = document.querySelector("aside.cadre-panneau .cadre-panneau-corps").getBoundingClientRect();
      return { bas: f.bottom, basCorps: p.bottom };
    });
    expect(r.bas).toBeGreaterThanOrEqual(r.basCorps - 1);
  });
  await test.step("REQ009_AC9_AC10_en_tete_du_projet_a_240_px_26_px_une_ligne_et_ordre_de_tabulation", async () => {
    const poignee = page.getByRole("separator", { name: "Largeur du panneau" });
    await poignee.focus();
    for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowLeft");
    await expect(poignee).toHaveAttribute("aria-valuenow", "240");
    const entete = page.locator(".fichiers-entete");
    expect((await entete.boundingBox()).height).toBe(26);
    const boites = await entete.locator("button").evaluateAll((l) => l.map((e) => e.getBoundingClientRect().toJSON()));
    expect(boites).toHaveLength(7);
    expect(new Set(boites.map((b) => Math.round(b.top))).size).toBe(1);
    // Tab : les boutons actifs de l'en-tête (Renommer et Supprimer sont désactivés), puis l'arbre.
    await page.getByRole("button", { name: "Nouveau fichier" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Nouveau dossier" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Suivre le fichier actif" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(arbre(page).locator("[tabindex='0']")).toBeFocused();
    // AC-009-10 : Maj+Tab depuis « Nouveau fichier » arrive sur le bouton de repli de l'en-tête du panneau.
    await page.getByRole("button", { name: "Nouveau fichier" }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(page.locator("aside.cadre-panneau").getByRole("button", { name: "Replier le panneau", exact: true })).toBeFocused();
  });
  await test.step("REQ034_AC12_clic_droit_dans_l_editeur_et_le_shell_n_ouvre_pas_le_menu_de_Yaide", async () => {
    await ligne(page, "a.txt").click();
    await expect(page.locator(".cm-content")).toBeVisible();
    for (const cible of [page.locator(".cm-content"), page.locator(".terminal:visible .xterm-screen")]) {
      const annule = await cible.evaluate((e) => {
        const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 });
        e.dispatchEvent(ev);
        return ev.defaultPrevented;
      });
      expect(annule).toBe(false);
      await expect(page.getByRole("menu")).toHaveCount(0);
    }
  });
  await test.step("REQ050_AC12_depot_sur_editeur_et_shell_n_insere_rien", async () => {
    await ouvrirPourEcrire(page, "a.txt");
    const editeur = page.getByRole("textbox", { name: "Éditeur a.txt" });
    await expect(editeur).toBeFocused();
    await saisir(page, ligne(page, "b.txt"));
    await survoler(page, editeur);
    await expect(arbre(page)).not.toHaveAttribute("data-depot", "");
    await lacher(page);
    await expect(editeur).toHaveText("a");
    const shell = page.locator(".terminal.xterm:visible");
    await saisir(page, ligne(page, "b.txt"));
    await survoler(page, shell);
    await lacher(page);
    await expect(page.locator(".terminal:visible .xterm-rows")).not.toContainText("b.txt");
    await expect(editeur).toHaveText("a");
    expect(fs.existsSync(path.join(dossier, "b.txt"))).toBe(true);
    await expect(ligne(page, "b.txt")).toBeVisible();
  });
});

test("REQ034_AC17_AC27_a_800_x_480_le_menu_et_son_sous_menu_restent_entiers_sur_la_derniere_ligne_visible_et_s_ouvrent_sous_la_ligne_au_clavier", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 480 });
  const dossier = await demarrer();
  for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(dossier, `f${String(i).padStart(2, "0")}.txt`), "x");
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await expect(ligne(page, "f39.txt")).toBeAttached();
  const entier = async (menu = page.getByRole("menu").first()) => {
    const b = await menu.boundingBox();
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(800);
    expect(b.y + b.height).toBeLessThanOrEqual(480);
    return b;
  };
  const lignes = arbre(page).getByRole("treeitem");
  const zone = await page.locator("aside.cadre-panneau .cadre-panneau-corps").boundingBox();
  const visibles = [];
  for (let i = 0; i < (await lignes.count()); i++) {
    const b = await lignes.nth(i).boundingBox();
    if (b && b.y >= zone.y && b.y + b.height <= zone.y + zone.height + 1) visibles.push({ i, b });
  }
  const derniere = lignes.nth(visibles.at(-1).i);
  await derniere.click({ button: "right" });
  const bas = await entier();
  // Il ne tient pas sous la ligne : il est retourné au-dessus du point.
  expect(bas.y).toBeLessThan(visibles.at(-1).b.y);
  // AC-034-27 : le sous-menu de « Nouveau… » reste entier, à côté du menu.
  await page.getByRole("menuitem", { name: "Nouveau…" }).click();
  const sousBas = await entier(page.getByRole("menu", { name: "Nouveau…" }));
  expect(sousBas.x).toBeGreaterThanOrEqual(bas.x + bas.width - 8);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // Le clic droit sur la dernière ligne a pu faire défiler l'arbre : on remonte en haut, puis on attend que la première ligne y soit.
  await lignes.first().scrollIntoViewIfNeeded();
  await lignes.first().focus();
  await expect.poll(async () => (await lignes.first().boundingBox())?.y).toBe(zone.y);
  // Seule la première ligne laisse la place dessous (10 commandes, DEC-133).
  const hauteB = await lignes.first().boundingBox();
  await page.keyboard.press("ContextMenu");
  const m = await entier();
  expect(Math.abs(m.y - (hauteB.y + hauteB.height))).toBeLessThanOrEqual(2);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("menu", { name: "Nouveau…" })).toBeVisible();
  await entier(page.getByRole("menu", { name: "Nouveau…" }));
});

// ---- T-037 : statut git dans l'arborescence et les onglets (REQ-039) ----

const couleurDe = (page, jeton) =>
  page.evaluate((j) => {
    const e = document.createElement("span");
    e.style.color = `var(${j})`;
    document.body.append(e);
    const v = getComputedStyle(e).color;
    e.remove();
    return v;
  }, jeton);
const styleDe = (loc, propriete = "color") => loc.evaluate((e, p) => getComputedStyle(e)[p], propriete);

test("REQ039_AC1_AC2_AC3_AC5_AC6_AC7_AC8_lettres_couleurs_points_et_mots_dans_l_arbre_et_les_onglets", async ({ page }) => {
  const dossier = depotExemple();
  const git = (...args) => spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=t@example.org", ...args], { cwd: dossier });
  fs.writeFileSync(path.join(dossier, ".gitignore"), "ignore.log\n");
  git("add", ".gitignore");
  git("commit", "-q", "-m", "ignore");
  fs.writeFileSync(path.join(dossier, "src", "main.rs"), "fn main() {}\n");
  fs.writeFileSync(path.join(dossier, "nouveau.txt"), "n\n");
  fs.writeFileSync(path.join(dossier, "indexe.txt"), "i\n");
  git("add", "indexe.txt");
  fs.writeFileSync(path.join(dossier, "ignore.log"), "x\n");
  yaide = await lancerYaide({ shell: "/bin/sh", dossier });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  // Fichiers : lettre à droite, nom coloré, mot complet à la fin du nom accessible.
  const cas = [
    ["nouveau.txt", "nouveau", "U", "--git-untracked"],
    ["indexe.txt", "ajouté", "A", "--git-added"],
  ];
  for (const [nom, mot, lettre, jeton] of cas) {
    const l = arbre(page).getByRole("treeitem", { name: `${nom}, ${mot}`, exact: true });
    await expect(l.locator(".liste-statut")).toHaveText(lettre);
    expect(await styleDe(l.locator(".liste-libelle"))).toBe(await couleurDe(page, jeton));
  }
  // Dossier : couleur du plus fort, point, aucune lettre, lettre et point masqués aux lecteurs d'écran.
  const src = arbre(page).getByRole("treeitem", { name: nomLigne("src, modifié") });
  await expect(src.locator(".liste-point")).toHaveCount(1);
  await expect(src.locator(".liste-statut")).toHaveCount(0);
  await expect(src.locator(".liste-point")).toHaveAttribute("aria-hidden", "true");
  expect(await styleDe(src.locator(".liste-libelle"))).toBe(await couleurDe(page, "--git-modified"));
  // Ignoré : pas de lettre.
  const ignore = arbre(page).getByRole("treeitem", { name: nomLigne("ignore.log, ignoré par git") });
  await expect(ignore).toBeVisible();
  await expect(ignore.locator(".liste-statut, .liste-point")).toHaveCount(0);
  // Fichier modifié dans un dossier, onglet coloré, ligne du fichier actif.
  await src.click();
  const main = arbre(page).getByRole("treeitem", { name: nomLigne("main.rs, modifié") });
  await expect(main.locator(".liste-statut")).toHaveText("M");
  await main.click();
  const onglet = page.getByRole("tab", { name: "main.rs, modifié", exact: true });
  await expect(onglet).toBeVisible();
  expect(await styleDe(onglet.locator(".onglet-nom"))).toBe(await couleurDe(page, "--git-modified"));
  await expect(main).toHaveAttribute("aria-current", "true");
  expect(await styleDe(main.locator(".liste-libelle"))).toBe(await couleurDe(page, "--git-modified"));
  await expect(arbre(page).getByRole("treeitem", { name: nomLigne("nouveau.txt, nouveau") })).not.toHaveAttribute("aria-current", "true");
  // Le nombre de changements est sur le rail, hors du nom accessible.
  await expect(page.getByRole("tab", { name: "Git", exact: true }).locator(".ya-badge")).toHaveText("3");
});

test("REQ039_AC1_AC5_AC037_7_ctrl_s_met_a_jour_la_lettre_l_onglet_et_le_compteur_sans_changer_de_panneau", async ({ page }) => {
  yaide = await lancerYaide({ shell: "/bin/sh", dossier: depotExemple() });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await ligne(page, "src").click();
  await ligne(page, "main.rs").click();
  await page.locator(".cm-content").first().click();
  await page.keyboard.type("// x\n");
  await page.keyboard.press("Control+s");
  const main = arbre(page).getByRole("treeitem", { name: "main.rs, modifié", exact: true });
  await expect(main.locator(".liste-statut")).toHaveText("M");
  const onglet = page.getByRole("tab", { name: "main.rs, modifié", exact: true });
  await expect(onglet).toBeVisible();
  expect(await styleDe(onglet.locator(".onglet-nom"))).toBe(await couleurDe(page, "--git-modified"));
  await expect(page.getByRole("tab", { name: "Git", exact: true }).locator(".ya-badge")).toHaveText("1");
});

test("REQ008_REQ009_AC9_en_tete_du_projet_fixe_et_nom_commencant_par_tilde", async ({ page }) => {
  const dossier = depotExemple();
  for (let i = 0; i < 80; i++) fs.writeFileSync(path.join(dossier, `f${String(i).padStart(2, "0")}.txt`), "x");
  fs.writeFileSync(path.join(dossier, "~x"), "texte");
  yaide = await lancerYaide({ shell: "/bin/sh", dossier });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await test.step("REQ009_AC9_l_en_tete_du_projet_ne_defile_pas_avec_l_arbre", async () => {
    await expect(ligne(page, "f79.txt")).toBeVisible();
    const entete = page.locator(".fichiers-entete");
    const avant = await entete.boundingBox();
    await page.locator("aside.cadre-panneau .cadre-panneau-corps").evaluate((e) => {
      e.scrollTop = e.scrollHeight;
    });
    expect(await page.locator("aside.cadre-panneau .cadre-panneau-corps").evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
    expect(await entete.boundingBox()).toEqual(avant);
    await expect(page.getByRole("button", { name: "Supprimer" })).toBeInViewport();
  });
  await test.step("REQ008_un_fichier_dont_le_nom_commence_par_tilde_s_ouvre_et_se_selectionne", async () => {
    const requete = page.waitForRequest((r) => r.method() === "GET" && r.url().includes("/api/fichier?chemin=~x"));
    await ligne(page, "~x").click();
    await requete;
    await expect(ligne(page, "~x")).toHaveAttribute("aria-selected", "true");
  });
});

const parChemin = (page, chemin) => arbre(page).locator(`[data-chemin="${chemin}"]`);

test("REQ050_AC4_partie_vide_reste_atteignable_a_800x480", async ({ page }) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "lot"));
  for (let i = 10; i < 50; i++) fs.writeFileSync(path.join(dossier, "lot", `f${i}.txt`), "x");
  yaide = await lancerYaide({ shell: "/bin/sh", dossier });
  await page.setViewportSize({ width: 800, height: 480 });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await parChemin(page, "lot").click();
  await expect(parChemin(page, "lot/f49.txt")).toBeAttached();
  // Les statuts git arrivent tard et redessinent l'arbre : on attend l'état stable avant de défiler.
  await expect(parChemin(page, "lot/f49.txt").locator(".liste-statut")).toHaveText("U");
  const defile = page.locator("aside.cadre-panneau .cadre-panneau-corps");
  await defile.evaluate((e) => (e.scrollTop = e.scrollHeight));
  const derniere = arbre(page).getByRole("treeitem").last();
  await expect(derniere).toBeInViewport();
  const source = parChemin(page, "lot/f49.txt");
  await saisir(page, source);
  // Sous la dernière ligne, il reste au moins une ligne de partie vide, même défilé au bout.
  const b = await derniere.boundingBox();
  const zone = await defile.boundingBox();
  expect(zone.y + zone.height - (b.y + b.height)).toBeGreaterThanOrEqual(b.height);
  await page.mouse.move(b.x + b.width / 2, b.y + b.height + 10, { steps: 6 });
  await expect(arbre(page)).toHaveAttribute("data-depot", "");
  await lacher(page);
  await expect.poll(() => fs.existsSync(path.join(dossier, "f49.txt"))).toBe(true);
  expect(fs.existsSync(path.join(dossier, "lot", "f49.txt"))).toBe(false);
});

test("REQ050_AC13_relecture_pendant_un_vrai_glisse", async ({ page }) => {
  await page.clock.install();
  const dossier = await ouvrir(page);
  await saisir(page, ligne(page, "a.txt"));
  await survoler(page, ligne(page, "Zeta"));
  fs.writeFileSync(path.join(dossier, "cree-pendant.txt"), "x");
  // Plus de deux relectures passent pendant que le bouton reste pressé : rien ne bouge.
  for (let i = 0; i < 2; i++) {
    const relecture = page.waitForResponse((r) => r.url().includes("/api/git/etat"));
    await page.clock.fastForward(3000);
    await relecture;
  }
  await expect(parChemin(page, "cree-pendant.txt")).toHaveCount(0);
  await expect(ligne(page, "Zeta")).toHaveAttribute("data-depot", "");
  await lacher(page);
  await expect(parChemin(page, "Zeta/a.txt")).toBeVisible();
  await expect(parChemin(page, "cree-pendant.txt")).toBeVisible();
  expect(fs.existsSync(path.join(dossier, "Zeta", "a.txt"))).toBe(true);
});

test("REQ125_AC1_parcours_de_copie_menu_en_tete_ctrl_c_ctrl_v_refuse_et_coller_sur_doc", async ({ page }) => {
  const dossier = depotExemple();
  fs.mkdirSync(path.join(dossier, "doc"));
  fs.writeFileSync(path.join(dossier, "doc", ".gardien"), "");
  fs.writeFileSync(path.join(dossier, "src", "a.txt"), "dans src");
  fs.writeFileSync(path.join(dossier, "a.txt"), "a");
  fs.writeFileSync(path.join(dossier, "b.txt"), "b");
  yaide = await lancerYaide({ shell: "/bin/sh", dossier });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await expect(arbre(page)).toBeVisible();
  const coller = page.getByRole("button", { name: "Coller" });
  const liberer = await retarder(page, "a.txt"); // AC-008-9 : la lecture de a.txt répond après l'ouverture du menu
  await ligne(page, "a.txt").click();
  await ligne(page, "b.txt").click({ modifiers: ["Control"] });
  await expect(page.getByRole("button", { name: "Copier" })).toBeEnabled();
  await expect(coller).toBeDisabled();
  await expect(page.getByRole("button", { name: "Renommer" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Supprimer" })).toBeEnabled();
  await ligne(page, "b.txt").click({ button: "right" });
  const m = menu(page, "Actions sur b.txt");
  await expect(arbre(page).getByRole("treeitem", { selected: true })).toHaveCount(2);
  await expect(m.getByRole("menuitem", { name: /^Coller/ })).toHaveAttribute("aria-disabled", "true");
  await page.mouse.move(0, 0); // le pointeur quitte le menu : un survol tardif ne déplace pas le focus pendant les flèches
  await expect(m.locator(":focus")).toHaveCount(1); // le menu a pris le focus avant les flèches
  liberer();
  await expect(page.getByRole("tab", { name: "a.txt" })).toBeVisible();
  await expect(m.getByRole("menuitem").first()).toBeFocused(); // l'éditeur ne reprend pas le focus
  await page.keyboard.press("Home");
  await expect(m.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowDown"); // « Copier », juste après « Nouveau… »
  await page.keyboard.press("Enter");
  await expect(m).toHaveCount(0);
  await expect(ligne(page, "b.txt")).toBeFocused();
  await expect(page.getByRole("alert").filter({ hasText: "copié" })).toHaveCount(0);
  await expect(coller).toBeEnabled();
  await ligne(page, "src").click();
  await coller.click();
  await expect(ligne(page, "a copie.txt")).toHaveAttribute("aria-selected", "true");
  await expect(ligne(page, "a copie.txt")).toBeFocused();
  await expect(arbre(page).getByRole("treeitem", { selected: true })).toHaveCount(2);
  expect(fs.readFileSync(path.join(dossier, "src", "a copie.txt"), "utf8")).toBe("a");
  expect(fs.readFileSync(path.join(dossier, "src", "b.txt"), "utf8")).toBe("b");
  expect(fs.readFileSync(path.join(dossier, "src", "a.txt"), "utf8")).toBe("dans src");
  expect(fs.existsSync(path.join(dossier, "a.txt")) && fs.existsSync(path.join(dossier, "b.txt"))).toBe(true);
  await expect(page.getByRole("alert").filter({ hasText: "copié" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /copie|b.txt/ })).toHaveCount(0);
  await page.keyboard.press("ArrowUp");
  await expect(ligne(page, "src")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Control+c");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Control+v");
  await expect(page.getByRole("alert").filter({ hasText: "src/ n'a pas été copié : un dossier ne peut pas être copié dans lui-même." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Fermer", exact: true })).toBeVisible();
  await expect(ligne(page, "a copie.txt")).toBeFocused();
  await expect(arbre(page).getByRole("treeitem", { selected: true })).toHaveCount(1);
  await expect(ligne(page, "a copie.txt")).toHaveAttribute("aria-selected", "true");
  expect(fs.readdirSync(path.join(dossier, "src")).sort()).toEqual(["a copie.txt", "a.txt", "b.txt", "main.rs"]);
  await ligne(page, "doc").click({ button: "right" });
  await menu(page, "Actions sur doc/").getByRole("menuitem", { name: /^Coller/ }).click();
  await expect(ligne(page, "doc")).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("alert").filter({ hasText: "copié" })).toHaveCount(0);
  const copieDoc = ligne(page, "src").first();
  await expect(copieDoc).toHaveAttribute("aria-selected", "true");
  await expect(arbre(page).getByRole("treeitem", { selected: true })).toHaveCount(1);
  await expect(copieDoc).toBeFocused();
  expect(fs.readFileSync(path.join(dossier, "doc", "src", "main.rs"), "utf8")).toContain("salut");
  expect(fs.existsSync(path.join(dossier, "doc", "src", "a copie.txt"))).toBe(true);
  expect(indexe(dossier)).toEqual([]);
});

/** Vrai clic dans la partie vide, en bas du panneau. */
const clicDansLeVide = async (page) => {
  const p = await vide(page);
  await page.mouse.click(p.x, p.y);
};

/** Envoie un événement `paste` sur l'élément qui a le focus, avec ces fichiers (`octets` : liste d'entiers) dans le presse-papiers. */
const collerFichiers = (page, fichiers) =>
  page.evaluate((liste) => {
    const dt = new DataTransfer();
    for (const { nom, octets } of liste) dt.items.add(new File([new Uint8Array(octets)], nom));
    const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
    document.activeElement.dispatchEvent(ev);
    return ev.defaultPrevented;
  }, fichiers);

test("REQ180_AC1_AC4_AC10_parcours_de_collage_depuis_l_explorateur_octets_liste_de_Yaide_et_hors_de_l_arbre", async ({ page }) => {
  const dossier = depotExemple();
  fs.writeFileSync(path.join(dossier, "a.txt"), "a");
  yaide = await lancerYaide({ shell: "/bin/sh", dossier });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await expect(arbre(page)).toBeVisible();
  const logo = [0, 255, 1, 254, 137, 80, 78, 71];
  await ligne(page, "src").click();
  await ligne(page, "src").focus();
  await collerFichiers(page, [{ nom: "n.txt", octets: [104, 105] }, { nom: "logo.png", octets: logo }]); // étape 1
  await expect(ligne(page, "n.txt")).toBeFocused();
  await expect(arbre(page).getByRole("treeitem", { selected: true })).toHaveCount(2);
  await expect(ligne(page, "src")).toHaveAttribute("aria-expanded", "true");
  expect([...fs.readFileSync(path.join(dossier, "src", "logo.png"))]).toEqual(logo);
  expect(fs.readFileSync(path.join(dossier, "src", "n.txt"), "utf8")).toBe("hi");
  await expect(page.getByRole("alert").filter({ hasText: "copié" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: /n\.txt|logo\.png/ })).toHaveCount(0);
  // étape 3 : a.txt copié dans Yaide, mais le presse-papiers du système a des fichiers : eux seuls sont collés
  await ligne(page, "a.txt").click({ modifiers: ["Control"] });
  await page.keyboard.press("Control+c");
  await ligne(page, "src").focus();
  await collerFichiers(page, [{ nom: "autre.txt", octets: [120] }]);
  await expect(ligne(page, "autre.txt")).toBeFocused();
  expect(fs.existsSync(path.join(dossier, "src", "autre.txt"))).toBe(true);
  expect(fs.existsSync(path.join(dossier, "src", "a.txt"))).toBe(false);
  // étape 4 : le focus dans l'éditeur, rien n'est créé
  await ligne(page, "a.txt").dblclick();
  const editeur = page.locator(".cm-content").first();
  await editeur.click();
  await collerFichiers(page, [{ nom: "ailleurs.txt", octets: [1] }]);
  // un collage dans l'arbre, ensuite, prouve que celui de l'éditeur n'a rien créé (le serveur traite les imports dans l'ordre)
  await ligne(page, "src").focus();
  await collerFichiers(page, [{ nom: "dernier.txt", octets: [2] }]);
  await expect(ligne(page, "dernier.txt")).toBeFocused();
  expect(fs.existsSync(path.join(dossier, "ailleurs.txt")) || fs.existsSync(path.join(dossier, "src", "ailleurs.txt"))).toBe(false);
  expect(fs.readFileSync(path.join(dossier, "a.txt"), "utf8")).toBe("a");
  // étape 5 (REQ180_AC18, REQ125_AC19, REQ125_AC14, REQ180_AC20) : `src` sélectionné, vrai clic dans la partie vide, vraie touche Ctrl+V
  await ligne(page, "a.txt").click();
  await page.keyboard.press("Control+c"); // la liste de Yaide : a.txt seul
  await ligne(page, "src").click();
  await clicDansLeVide(page);
  await expect(page.locator(".fichiers")).toBeFocused(); // REQ180_AC20 : le focus est sur le panneau, sans contour
  await expect(page.locator(".fichiers")).toHaveCSS("outline-style", "none");
  await expect(ligne(page, "src")).toHaveAttribute("aria-selected", "true"); // le clic ne change pas la sélection
  await page.keyboard.press("Control+v"); // liste de Yaide (a.txt, recopié ci-dessus) vers la racine
  await expect(ligne(page, "a copie.txt")).toBeFocused();
  expect(fs.readFileSync(path.join(dossier, "a copie.txt"), "utf8")).toBe("a");
  expect(fs.existsSync(path.join(dossier, "src", "a copie.txt"))).toBe(false);
  await ligne(page, "src").click();
  await clicDansLeVide(page);
  await collerFichiers(page, [{ nom: "racine.txt", octets: [7] }]);
  await expect(ligne(page, "racine.txt")).toBeFocused();
  expect(fs.readFileSync(path.join(dossier, "racine.txt")).length).toBe(1);
  expect(fs.existsSync(path.join(dossier, "src", "racine.txt"))).toBe(false);
});

test("REQ180_AC15_vraies_touches_Ctrl_V_et_Ctrl_C_apres_un_clic_sur_chaque_sorte_de_ligne", async ({ page }) => {
  const dossier = depotExemple();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  fs.mkdirSync(path.join(dossier, "dest"));
  fs.writeFileSync(path.join(dossier, "note.txt"), "texte");
  fs.writeFileSync(path.join(dossier, "page.md"), "# Page\n");
  fs.writeFileSync(path.join(dossier, "page.html"), "<p>salut</p>");
  fs.writeFileSync(path.join(dossier, "table.csv"), "a,b\n1,2\n");
  fs.copyFileSync(path.join("tests", "classeurs", "calc.xlsx"), path.join(dossier, "calc.xlsx"));
  fs.writeFileSync(path.join(dossier, "plan.jdiag"), JSON.stringify({ version: 1, boxes: [], links: [], arrows: [] }));
  fs.writeFileSync(path.join(dossier, "logo.png"), png);
  yaide = await lancerYaide({ shell: "/bin/sh", dossier });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  await expect(arbre(page)).toBeVisible();
  // écouteurs de la page : `paste` en capture (cible, `defaultPrevented` avant tout autre écouteur), `keydown` Ctrl+C en fin de propagation
  await page.evaluate(() => {
    window.__paste = [];
    window.__copie = [];
    // la page ne reçoit pas cet événement : aucun collage ne court contre les assertions de focus
    document.addEventListener("paste", (e) => { window.__paste.push({ chemin: e.target.closest?.("[data-chemin]")?.dataset.chemin ?? null, prevented: e.defaultPrevented }); e.stopPropagation(); }, true);
    window.addEventListener("keydown", (e) => { if (e.ctrlKey && e.key === "c") window.__copie.push(e.defaultPrevented); });
  });
  const lignes = [["src", null], ["note.txt", "note.txt"], ["page.md", "page.md"], ["page.html", "page.html"], ["table.csv", "table.csv"], ["calc.xlsx", "calc.xlsx"], ["plan.jdiag", "plan.jdiag"], ["logo.png", "logo.png"]];
  const coller = page.getByRole("button", { name: "Coller", exact: true });
  await expect(coller).toBeDisabled();
  for (const [i, [chemin, onglet]] of lignes.entries()) {
    await ligne(page, chemin).last().click();
    if (onglet) await expect(page.getByRole("tab", { name: onglet })).toBeVisible();
    else await expect(ligne(page, chemin)).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Control+v");
    await expect.poll(() => page.evaluate(() => window.__paste.length)).toBe(i + 1);
    expect(await page.evaluate((n) => window.__paste[n], i), chemin).toEqual({ chemin, prevented: false });
    await expect(ligne(page, chemin).last(), chemin).toBeFocused();
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => window.__copie.length)).toBe(i + 1);
    expect(await page.evaluate((n) => window.__copie[n], i), chemin).toBe(true);
    await expect(coller, chemin).toBeEnabled();
    await expect(ligne(page, chemin).last(), chemin).toBeFocused();
    // la liste copiée contient cette ligne : « Coller » dans `dest` la copie
    await ligne(page, "dest").click();
    const copie = page.waitForRequest((r) => r.url().includes("/api/fichiers/copier") && new URL(r.url()).searchParams.get("de") === chemin);
    await coller.click();
    await copie;
  }
});

test("REQ203_AC2_AC7_AC9_AC10_AC12_P159_suivre_le_fichier_actif_deux_groupes_rechargement_reconnexion_et_240_px", async ({ page }) => {
  await ouvrir(page);
  const suivre = page.locator(".fichiers-entete").getByRole("button", { name: "Suivre le fichier actif", exact: true });
  const selection = () => arbre(page).locator("[aria-selected='true']").evaluateAll((l) => l.map((e) => e.dataset.chemin));
  await test.step("REQ203_AC9_AC10_bouton_dernier_de_l_entete_nom_etat_et_taille", async () => {
    const noms = await page.locator(".fichiers-entete button").evaluateAll((l) => l.map((e) => e.getAttribute("aria-label")));
    expect(noms.at(-2)).toBe("Coller");
    expect(noms.at(-1)).toBe("Suivre le fichier actif");
    await expect(suivre).toHaveAttribute("aria-pressed", "false");
    const b = await suivre.boundingBox();
    expect([b.width, b.height]).toEqual([24, 24]);
    await suivre.hover();
    await expect(page.getByRole("tooltip")).toHaveText("Suivre le fichier actif");
    await suivre.click();
    await expect(suivre).toHaveAttribute("aria-pressed", "true");
    await expect(suivre).toHaveAccessibleName("Suivre le fichier actif");
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await arbre(page).locator("[tabindex='0']").focus();
    await page.keyboard.press("Shift+Tab");
    await expect(suivre).toBeFocused();
  });
  await test.step("REQ203_AC2_un_clic_dans_l_autre_groupe_selectionne_son_fichier", async () => {
    await ligne(page, "a.txt").click();
    await ligne(page, "b.txt").click();
    await expect(page.getByRole("tab", { name: "b.txt" })).toBeVisible();
    await saisir(page, page.getByRole("tab", { name: "b.txt" }));
    const groupe = page.locator(".cadre-groupe").first();
    const g = await groupe.boundingBox();
    await page.mouse.move(g.x + g.width - 12, g.y + g.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator(".cadre-groupe")).toHaveCount(2);
    const groupes = page.locator(".cadre-groupe");
    const g1 = groupes.filter({ has: page.getByRole("tab", { name: "a.txt" }) });
    const g2 = groupes.filter({ has: page.getByRole("tab", { name: "b.txt" }) });
    await g2.locator(".cm-content").click();
    await expect.poll(selection).toEqual(["b.txt"]);
    await g1.locator(".cm-content").click();
    await expect.poll(selection).toEqual(["a.txt"]);
    await g2.locator(".cm-content").click();
    await expect.poll(selection).toEqual(["b.txt"]);
  });
  await test.step("REQ203_AC7_rechargement_et_reconnexion_gardent_le_bouton_et_le_suivi_marche", async () => {
    await page.reload();
    await expect(arbre(page)).toBeVisible();
    await expect(suivre).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Déconnexion" }).click();
    await page.getByRole("dialog", { name: "Vous êtes déconnecté." }).getByRole("button", { name: "Fermer" }).click();
    await page.getByLabel("Mot de passe").fill("mdp");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(arbre(page)).toBeVisible();
    await expect(suivre).toHaveAttribute("aria-pressed", "true");
    await expect(ligne(page, "z.txt")).toHaveCount(0);
    await page.keyboard.press("Control+p");
    await page.getByRole("textbox", { name: "Chemin du fichier" }).fill("Zeta/z.txt");
    await expect(page.getByRole("option", { name: "Zeta/z.txt" })).toBeVisible(); // la liste des chemins arrive après la frappe
    await page.keyboard.press("Enter");
    await expect(ligne(page, "z.txt")).toHaveAttribute("aria-selected", "true");
    await expect.poll(selection).toEqual(["Zeta/z.txt"]);
    await suivre.click();
    await expect(suivre).toHaveAttribute("aria-pressed", "false");
    await page.reload();
    await expect(arbre(page)).toBeVisible();
    await expect(suivre).toHaveAttribute("aria-pressed", "false");
  });
  await test.step("REQ009_AC11_REQ203_AC12_a_240_px_les_sept_boutons_gardent_24_px_sur_une_ligne", async () => {
    const poignee = page.getByRole("separator", { name: "Largeur du panneau" });
    await poignee.focus();
    for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowLeft");
    await expect(poignee).toHaveAttribute("aria-valuenow", "240");
    const boites = await page.locator(".fichiers-entete button").evaluateAll((l) => l.map((e) => e.getBoundingClientRect().toJSON()));
    expect(boites).toHaveLength(7);
    for (const b of boites) expect([b.width, b.height]).toEqual([24, 24]);
    expect(new Set(boites.map((b) => Math.round(b.top))).size).toBe(1);
    const nom = await page.locator(".fichiers-projet").evaluate((e) => {
      e.textContent = "tres-long-dossier-".repeat(5);
      return { coupe: e.scrollWidth > e.clientWidth, points: getComputedStyle(e).textOverflow };
    });
    expect(nom).toEqual({ coupe: true, points: "ellipsis" });
    const apres = await page.locator(".fichiers-entete button").evaluateAll((l) => l.map((e) => e.getBoundingClientRect().toJSON()));
    expect(new Set(apres.map((b) => Math.round(b.top))).size).toBe(1);
  });
});

test("REQ008_AC10_REQ010_AC6_AC10_AC12_REQ034_AC4_REQ049_AC4_suppression_de_plusieurs_lignes_P195_P196_P197", async ({ page }) => {
  const dossier = depotExemple();
  const ecrire = (chemin, texte = "x") => {
    fs.mkdirSync(path.dirname(path.join(dossier, chemin)), { recursive: true });
    fs.writeFileSync(path.join(dossier, chemin), texte);
  };
  for (const c of ["doc/x.txt", "docs/y.txt", "ro/b.txt", "CHANGELOG.md", "notes.txt", "a.txt"]) ecrire(c);
  for (let i = 1; i <= 14; i++) ecrire(`captures/capture-${String(i).padStart(2, "0")}.png`);
  fs.chmodSync(path.join(dossier, "ro"), 0o555); // `ro/b.txt` ne peut pas être supprimé (P-196)
  try {
    yaide = await lancerYaide({ shell: "/bin/sh", dossier });
    await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
    await expect(arbre(page)).toBeVisible();
    const dlg = (nom) => page.getByRole("dialog", { name: nom });
    const items = (d) => d.getByRole("list", { name: "Éléments à supprimer" }).getByRole("listitem");

    await test.step("P-195_AC-008-10_un_clic_garde_le_focus_sur_la_ligne_et_Suppr_ouvre_le_dialogue", async () => {
      await ligne(page, "notes.txt").click();
      await expect(page.getByRole("tab", { name: "notes.txt" })).toBeVisible();
      await expect(ligne(page, "notes.txt")).toBeFocused();
      await page.keyboard.press("Delete");
      await expect(dlg("Supprimer notes.txt ?")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(ligne(page, "notes.txt")).toBeFocused();
    });
    await test.step("P-195_AC-010-6_AC-034-4_AC-049-4_menu_puis_dialogue_de_trois_lignes_et_suppression", async () => {
      await ligne(page, "CHANGELOG.md").click({ modifiers: ["Control"] });
      await ligne(page, "doc").click({ modifiers: ["Control"] });
      await expect(arbre(page).getByRole("treeitem", { selected: true })).toHaveCount(3);
      await ligne(page, "CHANGELOG.md").click({ button: "right" });
      const m = menu(page, "Actions sur CHANGELOG.md");
      await expect(m.getByRole("menuitem", { name: /^Supprimer/ })).not.toHaveAttribute("aria-disabled", "true");
      await expect(m.getByRole("menuitem", { name: /^Renommer/ })).toHaveAttribute("aria-disabled", "true");
      await m.getByRole("menuitem", { name: /^Supprimer/ }).click();
      const d = dlg("Supprimer 3 éléments ?");
      await expect(d).toBeVisible();
      await expect(items(d)).toHaveText(["doc/", "CHANGELOG.md", "notes.txt"]);
      await expect(d.getByRole("button", { name: "Annuler" })).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(ligne(page, "CHANGELOG.md")).toBeFocused();
      expect(fs.existsSync(path.join(dossier, "notes.txt"))).toBe(true);
      await page.keyboard.press("Delete");
      await expect(d).toBeVisible();
      await d.getByRole("button", { name: "Supprimer" }).click();
      await expect(d).toHaveCount(0);
      for (const c of ["doc", "CHANGELOG.md", "notes.txt"]) expect(fs.existsSync(path.join(dossier, c))).toBe(false);
      await expect(page.getByRole("tab", { name: "notes.txt" })).toHaveCount(0);
      await expect(ligne(page, "README.md")).toHaveAttribute("aria-selected", "true");
      await expect(arbre(page).getByRole("treeitem", { selected: true })).toHaveCount(1);
      await expect(ligne(page, "README.md")).toBeFocused();
      await page.keyboard.press("Delete");
      await expect(dlg("Supprimer README.md ?")).toBeVisible();
      await page.keyboard.press("Escape");
    });
    await test.step("P-196_AC-010-10_refus_de_ro_b_txt_le_dialogue_se_refait_avec_ce_qui_reste", async () => {
      await ligne(page, "ro").click();
      await expect(parChemin(page, "ro/b.txt")).toBeVisible();
      await ligne(page, "ro").click({ modifiers: ["Control"] });
      await ligne(page, "docs").click({ modifiers: ["Control"] });
      await parChemin(page, "ro/b.txt").click({ modifiers: ["Control"] });
      await ligne(page, "a.txt").click({ modifiers: ["Control"] });
      await page.keyboard.press("Delete");
      const d = dlg("Supprimer 3 éléments ?");
      await expect(items(d)).toHaveText(["docs/", "b.txt", "a.txt"]);
      await d.getByRole("button", { name: "Supprimer" }).click();
      const d2 = dlg("Supprimer 2 éléments ?");
      await expect(d2).toBeVisible();
      await expect(items(d2)).toHaveText(["b.txt", "a.txt"]);
      await expect(d2.getByRole("alert")).toHaveText("ro/b.txt : droits insuffisants.");
      await expect(d2.getByRole("button", { name: "Supprimer" })).toBeFocused();
      expect(fs.existsSync(path.join(dossier, "docs"))).toBe(false);
      expect(fs.existsSync(path.join(dossier, "a.txt")) && fs.existsSync(path.join(dossier, "ro", "b.txt"))).toBe(true);
      await expect(parChemin(page, "ro/b.txt")).toHaveAttribute("aria-selected", "true");
      await expect(ligne(page, "a.txt")).toHaveAttribute("aria-selected", "true");
      await d2.getByRole("button", { name: "Annuler" }).click();
      await expect(d2).toHaveCount(0);
      expect(fs.existsSync(path.join(dossier, "a.txt"))).toBe(true);
    });
    await test.step("P-197_AC-010-12_quatorze_noms_a_800_x_480_la_liste_defile_et_les_boutons_restent_entiers", async () => {
      await page.setViewportSize({ width: 800, height: 480 });
      await ligne(page, "captures").click();
      await ligne(page, "capture-01.png").click();
      await ligne(page, "capture-14.png").click({ modifiers: ["Shift"] });
      await page.getByRole("button", { name: "Supprimer" }).first().click();
      const d = dlg("Supprimer 14 éléments ?");
      const liste = d.getByRole("list", { name: "Éléments à supprimer" });
      await expect(liste).toHaveAttribute("tabindex", "0");
      await expect(items(d).first()).toHaveText("capture-01.png");
      await expect(items(d).first()).toBeInViewport({ ratio: 1 });
      await expect(items(d).last()).not.toBeInViewport();
      await expect(d.getByRole("button", { name: "Annuler" })).toBeInViewport({ ratio: 1 });
      await expect(d.getByRole("button", { name: "Supprimer" })).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Shift+Tab");
      await expect(liste).toBeFocused();
      await page.keyboard.press("End");
      await expect(items(d).last()).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(d).toHaveCount(0);
    });
  } finally {
    fs.chmodSync(path.join(dossier, "ro"), 0o755);
  }
});
