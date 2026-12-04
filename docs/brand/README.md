# The Toolbox brand

This folder is the brand kit: Kit the box turtle, the tagline, the versions
of the logo, and the app icon. One script draws every file here from one
drawing.

```bash
npm run brand   # writes docs/brand/ and public/ icons + og-image.png
```

Never edit a generated file by hand. Change the drawing, the masters, or the
colors in `scripts/brand/kit.ts`, run the script, and commit the result. The
script renders the PNGs with the Chromium that Playwright installs for the
end-to-end tests.

## Meet Kit

![Kit on a light ground](kit-mark.svg)

Kit is a box turtle whose shell is a toolbox. Kit learns slowly and keeps
what it learns, which is how Toolbox teaches.

- **Slow and steady wins.** Spaced practice beats cramming over weeks and
  months. Robert Bjork calls this a "desirable difficulty": study that feels
  slower now makes memory last longer. Toolbox schedules reviews, interleaves
  topics, and asks you to recall before it shows answers for this reason.
- **Foundations first.** A turtle's shell grows one layer at a time, and every
  topic in a Kit rests on its prerequisites.
- **The name holds the product.** A box turtle named Kit carries both words
  for a tool container. Kit also carries its home on its back, like a portable
  Kit or a self-hosted server.
- **The turtle is an old tool for thought.** Seymour Papert's Logo language
  used a turtle to teach children math and programming. In _Mindstorms_ (1980)
  he called it an "object-to-think-with."

The drawing has six parts, each one round-capped stroke, and an eye:

- **The dome** and **the body.** The body is one line from the neck, around
  the head, under the shell, and out to the tail.
- **The plates.** The center plate is a hexagon, the shape of a hex nut.
- **The seams** from the plates to the rim, and **the two legs**, mid-stride.
- **The eye** is amber, close to the orange eye of a male eastern box turtle.

## The tagline

**Tools for Thought.** Write it in title case, under or after the name:
"Toolbox: Tools for Thought." Do not shorten it or add words to it.

The phrase names software that helps people think and remember. Howard
Rheingold used it for his 1985 book _Tools for Thought_. Andy Matuschak and
Michael Nielsen used it in their 2019 essay "How can we develop transformative
tools for thought?", whose main example is spaced repetition. It also
alliterates with the name.

## Optical sizes

One stroke cannot serve every size. A stroke that reads in a 16 px tab looks
like a slab on a home screen. So the mark has four masters. Each draws the
same paths with the stroke, the eye, and the parts that suit the size a
person sees.

![The four masters, magnified and at their true size](kit-optical-sizes.png)

| Master   | Seen at              | Parts                       | Stroke | Eye  |
| -------- | -------------------- | --------------------------- | ------ | ---- |
| `tiny`   | 16 px on a 1x screen | dome, body, legs            | 8.5    | none |
| `small`  | 17 to 47 px          | adds the eye                | 5.2    | 2.8  |
| `medium` | 48 to 95 px          | all six                     | 4.4    | 2.6  |
| `large`  | 96 px and up         | all six                     | 3.6    | 2.8  |

Strokes and eyes are in the mark's 100-unit box. The size a person sees picks
the master, not the file's pixels: a 512 px launcher icon shows at about
48 dp, so it takes `medium`.

## Color

| Color           | Hex       | Token                                    | Use                                          |
| --------------- | --------- | ---------------------------------------- | -------------------------------------------- |
| Ink, light      | `#1e1c19` | `--color-on-surface` / `--color-ink`, light | Kit on a light ground                      |
| Ink, dark       | `#ebe7e0` | `--color-on-surface` / `--color-ink`, dark  | Kit on a dark ground and on the app tile   |
| Eye, light      | `#944905` | `--color-primary` / `--color-brand`, light  | Kit's eye on a light ground                |
| Eye, dark       | `#f0a429` | `--color-primary` / `--color-brand`, dark   | Kit's eye on a dark ground and on the tile |
| Surface, light  | `#f5f2ea` | `--color-surface`, light                    | Warm Paper light ground                    |
| Surface, dark   | `#191816` | `--color-surface`, dark                     | Warm Charcoal dark ground & tile end       |
| Tile start      | `#292723` | `--color-surface-elevated`, dark            | Warm Charcoal app tile start               |

`COLORS`, `GROUND`, and `TILE` in `scripts/brand/kit.ts` hold these as
literals, because a favicon cannot read a CSS token.

| Pair                                    | Contrast |
| --------------------------------------- | -------- |
| Tile ink on the tile's lighter corner   | 12.10:1  |
| Tile ink on the tile's darker corner    | 14.40:1  |
| Kit on the light surface (`#f5f2ea`)    | 15.20:1  |
| Kit on GitHub's light page (`#ffffff`)  | 17.00:1  |
| Dark Kit on the dark surface (`#191816`)| 14.40:1  |
| Dark Kit on GitHub's dark page (`#0d1117`)| 15.36:1 |
| Light amber eye on light surface        | 5.84:1   |
| Dark amber eye on dark surface / tile   | 8.49:1 / 7.13:1 |

WCAG 1.4.11 asks 3:1 for a graphic that a person must make out; every pairing
above — including Kit's amber eye on both light paper and dark charcoal —
clears WCAG AA (`4.5:1`) as well.

## Versions of the mark

![The four versions on their grounds](kit-mark-variants.png)

| File                 | Use                                                    |
| -------------------- | ------------------------------------------------------ |
| `kit-mark.svg`       | A light ground: charcoal ink with the light amber eye  |
| `kit-mark-dark.svg`  | A dark ground: warm parchment ink with the amber eye   |
| `kit-mark-black.svg` | One color: print, embossing, a surface with one ink    |
| `kit-mark-white.svg` | One color, reversed out of a color or a photograph     |

`kit-mark.png` and `kit-mark-dark.png` are the first two at 512 px, for places
that cannot show an SVG.

## The app icon

![The app icon](kit-app-icon-1024.png)

`kit-app-icon.svg` is the master for every launcher, home screen, and store
icon: the `medium` master in warm parchment (`#ebe7e0`) with Kit's amber eye
(`#f0a429`) on the warm charcoal tile (`#292723` → `#191816`). The tile has
corners of 22 percent of its side, the corner of an iOS icon (with a full-bleed
square background for `public/apple-touch-icon.png`). Kit is drawn at 80 percent
scale about the tile's middle. `kit-app-icon-1024.png` is the same icon for stores
and press kits.

## Clear space and minimum size

- **Clear space.** Keep other elements at least a quarter of the mark's height
  away from Kit, on every side.
- **Minimum size.** The logo files use the `large` master and read down to
  48 px. Below that, use the `small` or `tiny` master on the tile.

## Do and do not

Do:

- Use the generated files, at the size their master is for.
- Use the dark version on a dark ground and the white one on a photograph.
- Keep Kit calm and steady in words and pictures. Say "steady" more than
  "slow."

Do not:

- Redraw, stretch, rotate, or slant the mark, or add a shadow or an outline.
- Recolor the eye in the color versions.
- Use Kit as a loading spinner or on a timeout screen. A slow turtle there
  says the app is slow.
- Draw Kit to look like a famous cartoon turtle, or give Kit a mask or a
  weapon.
