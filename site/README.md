# The website

The page for https://aitrackingsystem.com: what the cloud version and the phone app do, how the work goes, common questions, and what the setup takes. It names no contact address: the owner does not want one there.
Plain HTML and CSS, English at `/` and Turkish at `/tr/`; no script on the page, no cookies, nothing from other servers. **It is not published yet.**

```sh
node site/build.mjs        # writes site/dist (not committed); then open site/dist/index.html
```

| To change | Edit |
| --- | --- |
| The words | `texts.mjs`, in both languages; they say what `README.md` and `README.tr.md` say |
| The branch of the guides it links to | `BRANCH` in `build.mjs`: `cloud` until that branch is in `main`, then `main` |
| The look | `style.css`; black and white, like [the logo](../docs/images/logo.svg) |
| The pictures | `docs/images`, the README's own, taken with the example project; `build.mjs` names them |
| The picture of a shared link | `share.html`, then take `share-en.png` and `share-tr.png` from it; its words are the page's heading |

Everything in `site/dist` goes on the server as it is. Beside the pages there are `robots.txt`, `sitemap.xml`, and `404.html`, which the server
has to be told to use for an address that is not there. The build with `--publish` links to `tr/`, the other one to `tr/index.html`, so that it opens from the disk too.

No prices, no payment, no contact address, and nothing the product does not do yet. `packages/server/test/site.test.ts` holds these rules.

![The page on a computer, in English](docs/desktop-en.jpg)

![The page on a phone, in Turkish](docs/phone-tr.jpg)
