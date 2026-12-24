# The website

The page for https://aitrackingsystem.com: what the app is for and what it can do, a board to play with, the phone, the hub, where it runs and what it needs, common questions, and the setup. It names no contact address: the owner does not want one there.
Plain HTML and CSS and one script, twelve languages: English at `/`, each other one in a folder of its own (`/tr/`, `/es/`, `/zh/`, `/hi/`, `/ar/`, `/pt/`, `/fr/`, `/de/`, `/ru/`, `/ja/`, `/ko/`); no cookies, nothing stored, nothing from other servers. **It is not published yet.**

```sh
node site/build.mjs        # writes site/dist (not committed); then open site/dist/index.html
```

| To change | Edit |
| --- | --- |
| The words | `texts/<language>.mjs`, in every language; they say what `README.md` and `README.tr.md` say |
| A language | a file in `texts/`, a line in `texts.mjs`, a card in `share.html` with its picture in `share/`, and its key in the test |
| The branch of the guides it links to | `BRANCH` in `build.mjs`: `cloud` until that branch is in `main`, then `main` |
| The look | `style.css`; black and white, like [the logo](../docs/images/logo.svg); the font is the phone app's |
| What moves and answers | `site.js`: the rain and the eye in it, the board, the hub that gets only noise, the terminal, **Stop everything** |
| What it needs to run | `needs` in `texts/`; the test holds the versions against the project's own files |
| The pictures | `docs/images`, the README's own, taken with the example project; `build.mjs` names them |
| The picture of a shared link | `share.html`, then take a picture of each card for `share/<language>.png`; its words are the page's heading |

The script is an extra. Without it the page has all its words and pictures, and what needs the script is not shown. Someone whose system asks for less motion
gets the page standing still. The script asks no server: the policy at the top of each page allows none. The board is a replay with fixed answers, and the page says so;
the encryption in the middle is real (the browser's own AES-256-GCM, with a key that is gone with the page).
The eye is cut out of `docs/images/logo.svg` by the place of its paths; the build stops if that drawing has another number of them.

Everything in `site/dist` goes on the server as it is. Beside the pages there are `robots.txt`, `sitemap.xml`, and `404.html`, which the server
has to be told to use for an address that is not there. The build with `--publish` links to `tr/`, the other one to `tr/index.html`, so that it opens from the disk too.

The languages beside English and Turkish were translated by an AI and not read by a native speaker yet. The apps and the guides are in English and Turkish only, and those pages say so.
Arabic runs from right to left, and the page is mirrored for it. A visitor picks the language in the menu; the page does not guess one.

No prices, no payment, no contact address, and nothing the product does not do yet. `packages/server/test/site.test.ts` holds these rules.

![The page on a computer, in English](docs/desktop-en.jpg)

![The page on a phone, in Turkish](docs/phone-tr.jpg)
