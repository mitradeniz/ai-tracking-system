# The website

The page for https://aitrackingsystem.com: what the app is for and what it can do, a shelf of books with example projects, a board to play with, the phone, the hub, where it runs and what it needs, common questions, and the setup. It names no contact address: the owner does not want one there.
Plain HTML and CSS and one script, twelve languages: English at `/`, each other one in a folder of its own (`/tr/`, `/es/`, `/zh/`, `/hi/`, `/ar/`, `/pt/`, `/fr/`, `/de/`, `/ru/`, `/ja/`, `/ko/`); no cookies, nothing stored, nothing from other servers.

```sh
node site/build.mjs        # writes site/dist (not committed); then open site/dist/index.html
```

| To change | Edit |
| --- | --- |
| The words | `texts/<language>.mjs`, in every language; they say what `README.md` and `README.tr.md` say |
| A language | a file in `texts/`, a line in `texts.mjs`, a card in `share.html` with its picture in `share/`, and its key in the test |
| The branch of the guides it links to | `BRANCH` in `build.mjs`: `cloud` until that branch is in `main`, then `main` |
| The look | `style.css`: a wall of stone in the light of candles, in the faded colours of a tomb's paintings; [the logo](../docs/images/logo.svg) stays black and white; the font is the phone app's |
| The books | `library` in `texts/`: a title, a picture's caption, a text, three steps and the order of the work |
| The books' pictures | `pictures.mjs` draws them; `build.mjs` writes each to `books/` as an SVG. The one with a falcon's head is the manager, the one with the striped headcloth is the person, the others are the chats |
| What moves and answers | `site.js`: the night at the start, the wall, the candles and the eye, the standing stones, the shelf, the board, the hub that gets only noise, the terminal |
| The code on the standing stones | `HALLS` in `build.mjs`: files of this repository |
| What it needs to run | `needs` in `texts/`; the test holds the versions against the project's own files |
| The pictures | `docs/images`, the README's own, taken with the example project; `build.mjs` names them. `computers.png`, `phone.png` and `cloud.png` here are copies of the README's with *Main computer* and *Other computer* written over the names of the Macs: a new picture there needs a new copy here |
| The picture of a shared link | `share.html`, then take a picture of each card for `share/<language>.png`; its words are the page's heading |

The page opens in the dark: small lights go over the wall, it shakes, the eye opens and the candles burn. For these five and a half seconds the page does not scroll; the person wants that nobody skips it.
It happens only at the top of the page, once a visit from outside, and never without the script or for someone whose system asks for less motion; if drawing fails, the page is free after nine seconds.
Whoever goes on finds: candles that burn down with the scrolling and go out at a touch, blocks that crack and fall out of the wall at the third touch, stones that rise and light up, papyrus that unrolls, books whose pages turn, and something written on the wall.

The script is an extra. Without it the page has all its words and pictures, and what needs the script is not shown. Someone whose system asks for less motion
gets the page standing still, and `stop` in the terminal does the same. The script asks no server: the policy at the top of each page allows none. The board is a replay with fixed answers, and the page says so;
the encryption in the middle is real (the browser's own AES-256-GCM, with a key that is gone with the page).
The eye is cut out of `docs/images/logo.svg` by the place of its paths; the build stops if that drawing has another number of them.

Everything in `site/dist` goes on the server as it is. Beside the pages there are `robots.txt`, `sitemap.xml`, and `404.html`, which the server
has to be told to use for an address that is not there. `_headers` is for Cloudflare Pages, which sends what is in it with every page (always HTTPS, and no other site may show the page inside its own) and does not serve the file itself. The build with `--publish` links to `tr/`, the other one to `tr/index.html`, so that it opens from the disk too.

The languages beside English and Turkish were translated by an AI and not read by a native speaker yet. The apps and the guides are in English and Turkish only, and those pages say so.
Arabic runs from right to left, and the page is mirrored for it. A visitor picks the language in the menu; the page does not guess one.

## Publishing

The site is on Cloudflare Pages, in the project `aitrackingsystem`, uploaded by hand; no push publishes it. The hub is on another machine and has no part in it, and DNS needs no change.
Publish only when the person asked for it.

**Online now:** `e0b2068`, since 25 December 2026. Before it: `df464fa` (25 December), `5a320ce` (24 December). Write the new commit here after each upload.

1. On an up-to-date `cloud`: `npx vitest run packages/server/test/site.test.ts`, then `node site/build.mjs --publish`. Note the commit.
2. Zip what is **in** `site/dist`, so that `index.html` is at the top: `cd site/dist && zip -qrX ../../site.zip . -x '.*'` (do not commit the zip).
3. In the Cloudflare dashboard, signed in by the person: Workers & Pages → `aitrackingsystem` → Create deployment → Production → the zip → Save and deploy.
4. Wait a minute or two until it is everywhere, then compare every file but `_headers` at https://aitrackingsystem.com with `site/dist`, see that `curl -sI https://aitrackingsystem.com/` has the lines of `_headers`, ask for an address that is not there (404), and open the pages in a browser with nothing cached.

**Back to the version before:** in the same project, under All deployments, the menu of the older one → Rollback to this deployment. Do not delete old deployments. The commit of each is in [PROGRESS.md](../docs/cloud/PROGRESS.md); building that commit gives the same files again.

**Cached files:** Cloudflare lets browsers keep the style, the script, pictures and fonts for four hours, but not the pages. So the build with `--publish` asks for each of them with a mark of its content (`style.css?v=…`):
another content is another address, the same content keeps its address, and nobody gets a new page with an old style. The build does this by itself; `site.test.ts` checks it for every language and the 404 page.

**No measuring:** Cloudflare's Web Analytics is off for this domain (Web Analytics → `aitrackingsystem.com` → Manage site → Real User Measurements: Disable). It would add a script of another server to every page; the pages' policy blocks that, and the console shows an error.

No prices, no payment, no contact address, and nothing the product does not do yet. `packages/server/test/site.test.ts` holds these rules.

![The page on a computer, in English](docs/desktop-en.jpg)

![The shelf with a book open, in Turkish](docs/books-tr.jpg)

![The page on a phone, in Turkish](docs/phone-tr.jpg)
