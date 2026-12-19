import { afterEach, expect, test, vi } from "vitest";
import { repondreAutorisationAgent } from "./api.js";

afterEach(() => vi.unstubAllGlobals());

const repondre = (statut, corps = {}) => {
  const fetch = vi.fn(async () => new Response(statut === 204 ? null : JSON.stringify(corps), { status: statut }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

test("REQ291_AC21_reponse_a_la_demande_envoyee_par_POST_et_rendue_selon_le_statut", async () => {
  const fetch = repondre(204, null);
  expect(await repondreAutorisationAgent("c 1", "d1", true)).toEqual({});
  expect(fetch.mock.calls[0][0]).toBe("/api/agent/conversations/c%201/autorisation");
  expect(fetch.mock.calls[0][1].method).toBe("POST");
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ demande: "d1", autoriser: true });
  // 404 : déjà traitée.
  repondre(404);
  expect(await repondreAutorisationAgent("c1", "d1", false)).toEqual({ disparue: true });
  // Autre erreur du serveur : la cause et le message.
  repondre(500, { cause: "erreur", message: "disque plein." });
  expect(await repondreAutorisationAgent("c1", "d1", false)).toMatchObject({ cause: "erreur", message: "disque plein." });
  // Connexion coupée.
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("réseau"))));
  expect(await repondreAutorisationAgent("c1", "d1", false)).toEqual({ coupure: true });
});
