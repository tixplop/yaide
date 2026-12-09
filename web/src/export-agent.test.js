import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("./api.js", () => ({ lireFichier: vi.fn(), posterExport: vi.fn(async () => true) }));
vi.mock("./export-pdf-page.js", () => ({ fichierPdf: vi.fn() }));
vi.mock("./export-html-page.js", () => ({ fichierHtml: vi.fn() }));
const api = await import("./api.js");
const { fichierPdf } = await import("./export-pdf-page.js");
const { fichierHtml } = await import("./export-html-page.js");
const { ecouterExports, traduireOptions } = await import("./export-agent.js");

class FauxEventSource {
  static instances = [];
  constructor(url) {
    this.url = url;
    this.ecouteurs = {};
    this.fermee = false;
    FauxEventSource.instances.push(this);
  }
  addEventListener(nom, f) {
    this.ecouteurs[nom] = f;
  }
  close() {
    this.fermee = true;
  }
  demande(d) {
    this.ecouteurs.export({ data: JSON.stringify(d) });
  }
}
const attendre = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  FauxEventSource.instances = [];
  vi.stubGlobal("EventSource", FauxEventSource);
  vi.clearAllMocks();
});
afterEach(() => vi.unstubAllGlobals());

it("REQ277_AC2_AC3_AC4_options_traduites_et_fichier_du_disque_posté", async () => {
  expect(traduireOptions("pdf", { page_size: "letter", orientation: "landscape", margins: "wide" })).toEqual({ format: "lettre", orientation: "paysage", marges: "larges" });
  expect(traduireOptions("pdf", {})).toEqual({});
  expect(traduireOptions("html", { width: "full", text_size: "small", theme: "dark" })).toEqual({ largeur: "pleine", taille: "petite", theme: "sombre" });
  expect(traduireOptions("html", { width: "narrow", theme: "light" })).toEqual({ largeur: "etroite", theme: "clair" });

  const arreter = ecouterExports();
  const flux = FauxEventSource.instances[0];
  expect(flux.url).toBe("/api/exports/flux");
  const pdf = new Blob(["pdf"]);
  const html = new Blob(["html"]);
  api.lireFichier.mockResolvedValue({ contenu: "# Titre" });
  fichierPdf.mockResolvedValue(pdf);
  fichierHtml.mockResolvedValue(html);
  flux.demande({ id: "1", path: "docs/notes.md", format: "pdf", options: { page_size: "letter", margins: "wide" } });
  flux.demande({ id: "2", path: "docs/notes.md", format: "html", options: { theme: "dark" } });
  await attendre();
  await attendre();
  expect(api.lireFichier).toHaveBeenCalledWith("docs/notes.md");
  expect(fichierPdf).toHaveBeenCalledWith("docs/notes.md", "# Titre", { format: "lettre", marges: "larges" });
  expect(fichierHtml).toHaveBeenCalledWith("docs/notes.md", "# Titre", { theme: "sombre" });
  expect(api.posterExport.mock.calls).toEqual([["1", pdf, "application/pdf"], ["2", html, "text/html"]]);
  arreter();
  expect(flux.fermee).toBe(true);
});

it("REQ277_AC6_erreur_de_lecture_ou_d_export_postée_en_json", async () => {
  const arreter = ecouterExports();
  const flux = FauxEventSource.instances[0];
  api.lireFichier.mockResolvedValueOnce({ cause: "introuvable", message: "File not found." });
  flux.demande({ id: "a", path: "x.md", format: "pdf", options: {} });
  await attendre();
  await attendre();
  expect(api.posterExport).toHaveBeenLastCalledWith("a", JSON.stringify({ erreur: "Export failed: File not found." }), "application/json");
  api.lireFichier.mockResolvedValueOnce({ contenu: "x" });
  fichierHtml.mockRejectedValueOnce(new Error("connexion perdue"));
  flux.demande({ id: "b", path: "x.md", format: "html", options: {} });
  await attendre();
  await attendre();
  expect(api.posterExport).toHaveBeenLastCalledWith("b", JSON.stringify({ erreur: "Export failed: connexion perdue" }), "application/json");
  arreter();
});

it("REQ277_AC6_flux_rouvert_après_une_coupure", async () => {
  vi.useFakeTimers();
  const arreter = ecouterExports();
  FauxEventSource.instances[0].onerror();
  expect(FauxEventSource.instances[0].fermee).toBe(true);
  await vi.advanceTimersByTimeAsync(2000);
  expect(FauxEventSource.instances).toHaveLength(2);
  arreter();
  vi.useRealTimers();
});
