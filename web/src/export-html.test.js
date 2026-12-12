import { expect, test } from "vitest";
import { documentHtml, nomHtml } from "./export-html.js";

const SYN = { keyword: "#0b3fd6", control: "#9b2fa0", string: "#a31515", function: "#6d5520", number: "#08704a", type: "#1f6f8b", variable: "#0a3c86", comment: "#336d1b", punctuation: "#1f1f1f" };
const CLAIR = { ink: "#1f1f1f", inkMuted: "#5c5c5c", info: "#005fb8", bg200: "#ffffff", apercuPage: "#ffffff", lineStrong: "#8a8a8a", apercuFond: "#f0f0f3", apercuEntete: "#e4e6f1", syn: SYN };
const SOMBRE = { ink: "#cccccc", inkMuted: "#a0a0a0", info: "#4daafc", bg200: "#1f1f1f", apercuPage: "#ffffff", lineStrong: "#737373", apercuFond: "#2a2d2e", apercuEntete: "#37373d", syn: { ...SYN, keyword: "#5aa2e0" } };
const DATA = "data:image/png;base64,AAAA";
const image = { png: DATA, largeur: 40, hauteur: 20 };

const html = (texte, options = {}) => documentHtml(texte, "notes.md", { couleurs: CLAIR, ...options });
const doc = (texte, options) => new DOMParser().parseFromString(html(texte, options), "text/html");

test("REQ260_AC2 : titre, h1, strong ; ni script, ni link, ni adresse hors data:, http(s) et #, ni texte de l'interface", () => {
  const d = doc("# Titre\n\nDu **gras**.\n\n[ancre](#titre) [site](https://exemple.org)");
  expect(d.title).toBe("notes.md");
  expect(d.querySelector("h1").textContent).toBe("Titre");
  expect(d.querySelector("p strong").textContent).toBe("gras");
  expect(html("# Titre")).not.toMatch(/<script|<link/i);
  for (const el of d.querySelectorAll("[src], [href]")) expect(el.getAttribute("src") ?? el.getAttribute("href")).toMatch(/^(data:|https?:\/\/|#)/);
  expect(d.body.textContent.replace(/\s+/g, " ").trim()).toBe("Titre Du gras. ancre site");
  expect(d.querySelectorAll("style")).toHaveLength(1);
});

test("REQ260_AC4 : --ink et fond selon le thème ; --md-* réglées de la partie du thème", () => {
  const clair = html("# T", { couleurs: CLAIR, reglees: { titre1: { couleur: "#aa0000" } }, theme: "clair" });
  expect(clair).toContain("--ink: #1f1f1f;");
  expect(clair).toContain("--bg-200: #ffffff;");
  expect(clair).toContain("--md-titre1-couleur: #aa0000;");
  expect(clair).toContain("--msg-info: #dbe9f5;");
  const sombre = html("# T", { couleurs: SOMBRE, reglees: { titre1: { couleur: "#ff8800" } }, theme: "sombre" });
  expect(sombre).toContain("--ink: #cccccc;");
  expect(sombre).toContain("--bg-200: #1f1f1f;");
  expect(sombre).toContain("--md-titre1-couleur: #ff8800;");
  expect(sombre).toContain("--msg-info: #25323e;");
  expect(sombre).not.toContain("#aa0000");
  expect(clair).toContain("h1 { color: var(--md-titre1-couleur, var(--ink)); }");
});

test("REQ260_AC5 : trois img data: dans l'ordre ; image absente et mermaid illisible restent du texte", () => {
  const texte = "```mermaid\ngraph LR\n  A-->B\n```\n\n![[logo.png]]\n\n![[plan.jdiag]]";
  const images = { "graph LR\n  A-->B\n": { ...image, png: "data:image/svg+xml;charset=utf-8,%3Csvg" }, "logo.png": image, "plan.jdiag": { ...image, png: "data:image/png;base64,BBBB" } };
  const imgs = [...doc(texte, { images }).querySelectorAll("img")];
  expect(imgs.map((i) => i.getAttribute("src"))).toEqual(["data:image/svg+xml;charset=utf-8,%3Csvg", DATA, "data:image/png;base64,BBBB"]);
  expect(imgs.map((i) => i.getAttribute("alt"))).toEqual(["Diagramme", "logo.png", "plan.jdiag"]); // AC-260-14
  expect(imgs[0].closest(".ya-diagramme")).not.toBeNull();
  const d = doc("![[absent.png]]\n\n```mermaid\nillisible\n```", { images: {} });
  expect(d.querySelector("img")).toBeNull();
  expect(d.querySelector("p").textContent).toBe("![[absent.png]]");
  expect(d.querySelector("pre").textContent).toBe("illisible\n");
  expect(d.querySelector("[data-diagramme]")).toBeNull();
});

test("REQ261_AC8 : l'image d'un .jkbn se place comme celle d'un .jdiag ; sans image, la balise reste du texte", () => {
  const images = { "suivi.jkbn": { ...image, png: "data:image/png;base64,CCCC" }, "plan.jdiag": { ...image, png: "data:image/png;base64,BBBB" } };
  const imgs = [...doc("![[plan.jdiag]]\n\n![[suivi.jkbn]]", { images }).querySelectorAll("img")];
  expect(imgs.map((i) => [i.getAttribute("alt"), i.getAttribute("src")])).toEqual([["plan.jdiag", "data:image/png;base64,BBBB"], ["suivi.jkbn", "data:image/png;base64,CCCC"]]);
  const d = doc("![[vide.jkbn]]\n\n![[absent.jkbn]]", { images: {} });
  expect(d.querySelector("img")).toBeNull();
  expect([...d.querySelectorAll("p")].map((p) => p.textContent)).toEqual(["![[vide.jkbn]]", "![[absent.jkbn]]"]);
});

test("REQ260_AC6 : code coloré, case cochée désactivée, lien web gardé, lien projet en texte, HTML échappé", () => {
  const texte = "```rust\nfn main() {}\n```\n\n- [x] fait\n- [ ] à faire\n\n[site](https://exemple.org) et [a](docs/a.md)\n\n<b>x</b>";
  const source = html(texte);
  const d = new DOMParser().parseFromString(source, "text/html");
  const fn = [...d.querySelectorAll("pre span")].find((s) => s.textContent === "fn");
  expect(source).toMatch(new RegExp(`\\.${fn.className}\\s*\\{[^}]*color: var\\(--syn-keyword\\)`));
  expect(source).toContain("--syn-keyword: #0b3fd6;");
  const cases = [...d.querySelectorAll("li.ya-tache input")];
  expect(cases.map((c) => [c.checked, c.disabled])).toEqual([[true, true], [false, true]]);
  expect(cases.every((c) => !c.hasAttribute("data-ligne"))).toBe(true);
  const liens = [...d.querySelectorAll("a")];
  expect(liens).toHaveLength(1);
  expect(liens[0].getAttribute("href")).toBe("https://exemple.org");
  expect(d.body.textContent).toContain("et a");
  expect(d.querySelector("b")).toBeNull();
  expect(d.body.textContent).toContain("<b>x</b>");
});

test("REQ260_AC2 : seuls les liens http(s) et les ancres gardent leur href (ftp:, mailto:, fichier du projet : texte)", () => {
  const d = doc("[a](ftp://h/f) [b](mailto:x@y.z) [c](docs/c.md) [d](https://exemple.org) [e](#t)");
  expect([...d.querySelectorAll("a")].map((a) => a.getAttribute("href"))).toEqual(["https://exemple.org", "#t"]);
  expect(d.body.textContent.trim()).toBe("a b c d e");
});

test("REQ260_AC6 : code en ligne d'un paragraphe en --md-code-couleur", () => {
  expect(html("`x`")).toMatch(/:is\(p, li\):not\(blockquote \*, table \*\) code:not\(pre code, a code\) \{ color: var\(--md-code-couleur, var\(--ink\)\); \}/);
});

test("REQ260_AC8 : nom du fichier", () => {
  expect(nomHtml("docs/notes.markdown")).toBe("notes.html");
  expect(nomHtml("notes.md")).toBe("notes.html");
  expect(nomHtml("a/Makefile")).toBe("Makefile.html");
});

test("REQ260_AC14 : viewport, color-scheme, fonds, lien sans target ni title, largeurs et tailles", () => {
  const d = doc("[site](https://exemple.org)");
  expect(d.querySelector('meta[name="viewport"]').getAttribute("content")).toBe("width=device-width, initial-scale=1");
  const lien = d.querySelector("a");
  expect(lien.hasAttribute("target")).toBe(false);
  expect(lien.hasAttribute("title")).toBe(false);
  expect(html("x")).toContain("color-scheme: light;");
  expect(html("x")).toContain("--bg-200: #ffffff;");
  expect(html("x", { couleurs: SOMBRE, theme: "sombre" })).toContain("color-scheme: dark;");
  expect(html("x", { couleurs: SOMBRE, theme: "sombre" })).toContain("--bg-200: #1f1f1f;");
  expect(html("x")).toContain("max-width: 50em;");
  expect(html("x", { largeur: "etroite" })).toContain("max-width: 40em;");
  expect(html("x", { largeur: "pleine" })).toContain("max-width: none;");
  expect(html("x")).toContain("font-size: 16px;");
  expect(html("x", { taille: "petite" })).toContain("font-size: 14px;");
  expect(html("x", { taille: "grande" })).toContain("font-size: 18px;");
  expect(html("x")).toContain("padding: 32px;");
  expect(html("x")).toContain("overflow-wrap: anywhere;");
});

test("REQ175_AC23 : options de l'image en style en ligne, bloc centré avec align ; sans option inchangé ; alt sans les options", () => {
  const images = { "logo.png:w=320px;h=200px;align=center": image, "logo.png:w=50%": image, "logo.png": image };
  const d = doc(Object.keys(images).map((n) => `![[${n}]]`).join("\n\n"), { images });
  const [centre, pour, nu] = [...d.querySelectorAll("img")];
  expect(centre.getAttribute("style")).toBe("max-width: 100%; width: 320px; aspect-ratio: 320 / 200; height: auto");
  expect(centre.parentElement.className).toBe("ya-image-md-rangee ya-aligne-centre");
  expect(centre.getAttribute("alt")).toBe("logo.png");
  expect(centre.hasAttribute("width")).toBe(false);
  expect(pour.getAttribute("style")).toBe("max-width: 100%; width: 50%; aspect-ratio: 40 / 20; height: auto");
  expect(pour.parentElement.tagName).toBe("P");
  expect([nu.getAttribute("width"), nu.getAttribute("height"), nu.hasAttribute("style")]).toEqual(["40", "20", false]);
  expect(html("x")).toContain(".ya-aligne-centre { text-align: center; }");
});

test("REQ179_AC16_REQ261_AC14 : options d'un whiteboard et d'un kanban en style en ligne, alt sans les options", () => {
  const dessin = { png: DATA, largeur: 400, hauteur: 250 };
  const images = { "notes.jdiag:w=320px;h=200px;align=center": dessin, "suivi.jkbn:w=50%;align=right": dessin };
  const d = doc(Object.keys(images).map((n) => `![[${n}]]`).join("\n\n"), { images });
  const [wb, kb] = [...d.querySelectorAll("img")];
  expect(wb.getAttribute("style")).toBe("max-width: 100%; width: 320px; aspect-ratio: 320 / 200; height: auto");
  expect(wb.parentElement.className).toBe("ya-image-md-rangee ya-aligne-centre");
  expect(wb.getAttribute("alt")).toBe("notes.jdiag");
  expect(kb.getAttribute("style")).toBe("max-width: 100%; width: 50%; aspect-ratio: 400 / 250; height: auto");
  expect(kb.parentElement.className).toBe("ya-image-md-rangee ya-aligne-droite");
  expect(kb.getAttribute("alt")).toBe("suivi.jkbn");
  expect(kb.getAttribute("src")).toBe(DATA);
});
