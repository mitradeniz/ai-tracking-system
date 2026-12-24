/**
 * The languages of the site, in the order of the menu. Each file in texts/ has every word of the page, with the same keys;
 * its name is the folder of the page (English is at the top). They say what README.md says: change them together.
 * No prices, and nothing the product does not do yet. The languages beside English and Turkish are translated by an AI; no native speaker has read them yet.
 */

import en from "./texts/en.mjs";
import tr from "./texts/tr.mjs";
import es from "./texts/es.mjs";
import zh from "./texts/zh.mjs";
import hi from "./texts/hi.mjs";
import ar from "./texts/ar.mjs";
import pt from "./texts/pt.mjs";
import fr from "./texts/fr.mjs";
import de from "./texts/de.mjs";
import ru from "./texts/ru.mjs";
import ja from "./texts/ja.mjs";
import ko from "./texts/ko.mjs";

export const languages = { en, tr, es, zh, hi, ar, pt, fr, de, ru, ja, ko };
