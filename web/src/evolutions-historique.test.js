import { describe, expect, test } from "vitest";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { lireEvolutions } from "./evolutions-source.js";

// Dernière version publiée avant REQ-241 : les suivantes passent par une clé de tâche.
const DERNIERE = [0, 97, 0];

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 1 << 26 });
}

function superficiel() {
  try {
    return git("rev-parse", "--is-shallow-repository").trim() !== "false";
  } catch {
    return true;
  }
}

const evolutions = lireEvolutions(readFileSync("EVOLUTIONS.md", "utf8"));

// Versions publiées (≤ DERNIERE) dont un commit `feat(T-…)` n'est pas un « Allègement ».
function versionsAvecEvolution() {
  const versions = [];
  let visible = false;
  for (const ligne of git("log", "--reverse", "--format=%D%x09%s").split("\n")) {
    const tab = ligne.indexOf("\t");
    if (tab < 0) continue;
    const sujet = ligne.slice(tab + 1);
    if (/^feat\(T-/.test(sujet) && !/llègement/i.test(sujet)) visible = true;
    const tag = /tag: (v(\d+)\.(\d+)\.(\d+))(?=,|$)/.exec(ligne.slice(0, tab));
    if (!tag) continue;
    const n = tag.slice(2).map(Number);
    const avant = n[0] - DERNIERE[0] || n[1] - DERNIERE[1] || n[2] - DERNIERE[2];
    if (visible && avant <= 0) versions.push(tag[1]);
    visible = false;
  }
  return versions;
}

describe("historique des évolutions", () => {
  test.skipIf(superficiel())("REQ241_AC6 chaque version publiée avec une évolution a une phrase", () => {
    const versions = versionsAvecEvolution();
    expect(versions.length).toBeGreaterThan(50);
    const sansPhrase = versions.filter((v) => !evolutions.some((e) => e.cle === v));
    expect(sansPhrase).toEqual([]);
  });

  test("REQ241_AC7 chaque phrase est une seule phrase courte, sans jargon", () => {
    expect(evolutions.length).toBeGreaterThan(50);
    for (const { cle, phrase } of evolutions) {
      const ou = `${cle} : ${phrase}`;
      expect(phrase.endsWith("."), ou).toBe(true);
      expect(/\.\s.*\.$/.test(phrase), ou).toBe(false);
      expect(phrase.length, ou).toBeLessThanOrEqual(140);
      expect(/T-\d|REQ-|AC-|`/.test(phrase), ou).toBe(false);
    }
  });
});
