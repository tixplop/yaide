// Bundle à part `classeur.js` (REQ-262, DEC-162) : le moteur de calcul IronCalc en WebAssembly, chargé au premier classeur.
import init, { Model } from "@ironcalc/wasm-xlsx";

window.yaideClasseur = { init, Model };
