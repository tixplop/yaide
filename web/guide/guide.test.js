import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { expect, test } from "vitest";
import { NOMS } from "../../e2e/guide/captures.mjs";
import { fichiers } from "./chapitres.js";

const lire = (f) => readFileSync(`web/guide/${f}`, "utf8");
const images = (texte) => [...texte.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)].map((m) => ({ alt: m[1], chemin: m[2] }));

test("REQ217_AC3_chaque_chapitre_a_un_titre_du_texte_et_une_image_avec_alt_et_fichier_et_aucune_image_orpheline", () => {
  expect(fichiers.length).toBeGreaterThan(0);
  const citees = new Set();
  for (const f of fichiers) {
    const texte = lire(f);
    expect(texte, `${f} : titre`).toMatch(/^# \S.*\n/);
    const sansImages = texte.replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/^#.*$/gm, "").trim();
    expect(sansImages.length, `${f} : texte`).toBeGreaterThan(200);
    const liste = images(texte);
    expect(liste.length, `${f} : image`).toBeGreaterThan(0);
    for (const { alt, chemin } of liste) {
      expect(alt.trim(), `${f} : alt de ${chemin}`).not.toBe("");
      expect(chemin, `${f} : chemin`).toMatch(/^images\/[a-z0-9-]+\.png$/);
      expect(existsSync(`web/guide/${chemin}`), `${f} : fichier ${chemin}`).toBe(true);
      citees.add(chemin.replace("images/", ""));
    }
    expect(texte, `${f} : pas de lien`).not.toMatch(/(?<!!)\[[^\]]+\]\([^)]+\)/);
  }
  expect(fichiers.every((f) => existsSync(`web/guide/${f}`))).toBe(true);
  const presentes = readdirSync("web/guide/images");
  expect(presentes.filter((f) => !citees.has(f)), "images orphelines").toEqual([]);
});

test("REQ217_AC4_la_liste_des_captures_du_script_est_celle_des_fichiers_d_image_du_guide", () => {
  const fichiersImage = readdirSync("web/guide/images").filter((f) => f.endsWith(".png")).map((f) => f.replace(/\.png$/, ""));
  expect(new Set(NOMS).size).toBe(NOMS.length);
  expect([...NOMS].sort()).toEqual(fichiersImage.sort());
});

test("REQ217_AC5_le_bundle_du_guide_pese_moins_de_8_Mo_et_contient_textes_et_images", () => {
  const bundle = statSync("web/dist/guide.js");
  const taille = bundle.size;
  expect(taille).toBeLessThan(8 * 1024 * 1024);
  const js = readFileSync("web/dist/guide.js", "utf8");
  expect(js).toContain("Démarrer et se connecter");
  expect(js).toContain("data:image/png;base64");
});
