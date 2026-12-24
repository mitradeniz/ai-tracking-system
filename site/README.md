# The website

The page for https://aitrackingsystem.com: what the app is for and what it can do, a board to play with, the phone, the hub, where it runs and what it needs, common questions, and the setup. It names no contact address: the owner does not want one there.
Plain HTML and CSS and one script, English at `/` and Turkish at `/tr/`; no cookies, nothing stored, nothing from other servers. **It is not published yet.**

```sh
node site/build.mjs        # writes site/dist (not committed); then open site/dist/index.html
```

| To change | Edit |
| --- | --- |
| The words | `texts.mjs`, in both languages; they say what `README.md` and `README.tr.md` say |
| The branch of the guides it links to | `BRANCH` in `build.mjs`: `cloud` until that branch is in `main`, then `main` |
| The look | `style.css`; black and white, like [the logo](../docs/images/logo.svg); the font is the phone app's |
| What moves and answers | `site.js`: the rain and the eye in it, the board, the hub that gets only noise, the terminal, **Stop everything** |
| What it needs to run | `needs` in `texts.mjs`; the test holds the versions against the project's own files |
| The pictures | `docs/images`, the README's own, taken with the example project; `build.mjs` names them |
| The picture of a shared link | `share.html`, then take `share-en.png` and `share-tr.png` from it; its words are the page's heading |

The script is an extra. Without it the page has all its words and pictures, and what needs the script is not shown. Someone whose system asks for less motion
gets the page standing still. The script asks no server: the policy at the top of each page allows none. The board is a replay with fixed answers, and the page says so;
the encryption in the middle is real (the browser's own AES-256-GCM, with a key that is gone with the page).
The eye is cut out of `docs/images/logo.svg` by the place of its paths; the build stops if that drawing has another number of them.

Everything in `site/dist` goes on the server as it is. Beside the pages there are `robots.txt`, `sitemap.xml`, and `404.html`, which the server
has to be told to use for an address that is not there. The build with `--publish` links to `tr/`, the other one to `tr/index.html`, so that it opens from the disk too.

No prices, no payment, no contact address, and nothing the product does not do yet. `packages/server/test/site.test.ts` holds these rules.

![The page on a computer, in English](docs/desktop-en.jpg)

![The page on a phone, in Turkish](docs/phone-tr.jpg)
