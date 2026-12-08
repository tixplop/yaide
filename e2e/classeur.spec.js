import { test, expect } from "@playwright/test";
import { depotExemple, lancerYaide, ouvrirYaide } from "./aides.js";

test.skip(({ browserName }) => browserName !== "chromium", "Chromium seul (DEC-037)");

let yaide;
test.afterEach(() => yaide?.arreter());

// DEC-162 : le moteur WebAssembly se charge dans Chromium sous la règle de sécurité de la page (`'wasm-unsafe-eval'`) et calcule.
test("REQ263_AC2_moteur_charge_sous_la_csp_et_calcule", async ({ page }) => {
  yaide = await lancerYaide({ dossier: depotExemple() });
  await ouvrirYaide(page, yaide.origine, "mdp", { shell: false });
  const violations = [];
  page.on("console", (m) => /Content Security Policy/i.test(m.text()) && violations.push(m.text()));
  const valeur = await page.evaluate(async () => {
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "/classeur.js";
      s.onload = resolve;
      s.onerror = () => reject(new Error("classeur.js"));
      document.head.append(s);
    });
    const { init, Model } = window.yaideClasseur;
    await init({ module_or_path: "/classeur.wasm" });
    const m = new Model("essai", "en", "UTC", "en");
    m.setUserInput(0, 1, 1, "=SUM(1,2)*2");
    m.evaluate();
    return m.getFormattedCellValue(0, 1, 1);
  });
  expect(valeur).toBe("6");
  expect(violations).toEqual([]);
});
