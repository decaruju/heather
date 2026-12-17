# Heather

Preview a heather yarn before it exists. Give the colours of the individual fibers and the
percentage of each, pick a ply and a weight, and see the yarn as a strand, as a wound ball,
as a 10 cm swatch and as a raglan sweater.

- **Yarn**: every fiber is drawn in 3D, twisted into plies.
- **Swatch**: 10 × 10 cm of stockinette with a garter border, at the standard gauge of the
  chosen weight. Every stitch is real geometry.
- **Ball**: a hand-wound ball, each strand resting on the ones below it.
- **Sweater**: a top-down raglan pullover laid flat, with 2×2 ribbing, dressed in a fabric
  texture rendered from the same stitch geometry.

The recipe lives in the page address, so copying the link shares the yarn.

## Run locally

No build step. Serve the folder with any static server:

    python3 -m http.server 8000

then open http://localhost:8000.

## Deploy on GitHub Pages

1. Push this repository to GitHub.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**.
4. Choose branch **main** and folder **/ (root)**, then **Save**.

The site is published at `https://<user>.github.io/<repository>/` after about a minute.

## Layout

    index.html        page and controls
    css/style.css     styles
    js/main.js        state, controls, share link
    js/texture.js     paints the yarn surface, fiber by fiber
    js/yarn.js        3D fiber close-up
    js/knit.js        stitch geometry
    js/ball.js        the wound ball
    js/swatch.js      the swatch
    js/lighting.js    studio lights and table shared by the 3D views
    js/hairs.js       stray fibers drawn at true width
    js/sweater.js     the sweater and its baked fabric
    vendor/           three.js (MIT)
