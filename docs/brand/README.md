# Seam brand

![The Seam lockup on paper and on ink](../figures/seam_logo.png)

**Name.** Seam. The seam is the stitched ridge on a cricket ball, and seam bowlers are the fast and fast-medium bowlers this studio is built for. A seam is also where two pieces join. Here that is the camera's numbers and the coach's eye.

**Mark.** A ball with four stitches across its seam (`seam-mark.svg`). The stitches step upward and read as an S.

- Grid: 24 units. Disc radius 11, centred at (12, 12).
- Stitches: four round-capped strokes, 2.4 units wide, cut out of the disc so the mark sits on any background.
- Colour: ink `#171717` on paper `#fafafa`, or paper on ink. No other colours and no outline version.
- Smallest size: 16 px.
- Clear space: half the disc radius on every side.

**Wordmark.** "Seam" in Geist Sans, weight 500, tracking -0.03em. In the lockup the mark is 1.3 times the font size of the word and the gap is about 0.4 times the mark's width; the top bar uses a 22 px mark, a 17 px word and an 8 px gap.

**In code.** `web/src/ui/Logo.tsx` holds the geometry, the `Logo` component, the canvas version for share images and `APP_NAME`.

**Unchanged on purpose.** The repository is still `SportsPostureAnalysis`, the Python package is `bowling_biomech`, the data folder is `~/.sportsposture` and the token header is `X-SPA-Token`. Renaming those would break existing installs.
