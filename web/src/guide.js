// Bundle `guide.js` (REQ-217, DEC-135) : les chapitres du guide et leurs images, lus au premier clic sur « Guide utilisateur ».
// `guide:chapitres` est un module virtuel de `esbuild.mjs` : les `.md` en texte, les `.png` en data URL.
import { chapitres, images } from "guide:chapitres";

window.yaideGuide = { chapitres, images };
