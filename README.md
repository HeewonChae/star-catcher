# Star Catcher

A small arcade game for the browser. Stars fall from the night sky; slide the basket under them and keep out of the way of the rocks. Chains of catches multiply the score, a catch in the exact middle of the basket counts double and lights a star in a constellation, and a full Fever gauge turns every rock into a star for eight seconds. A run lasts a few minutes and plays by touch on a phone held upright, or with mouse or keyboard.

## How to play

- **Move**: drag a finger, move the mouse, or use the arrow keys or `A`/`D`.
- **Dash**: tap or click far from the basket, press Shift, or double-tap a direction. It recharges in under a second.
- Catch stars (+1), gold stars (+5) and shooting stars (+10). Every 10 catches in a row adds 1 to the multiplier, up to x5. A missed star breaks the chain.
- A catch on the gold notch in the middle of the basket is **perfect**: double points, and one more star in the constellation drawn in the sky. A finished constellation gives +50 and stays collected between runs. There are eight.
- Rocks cost a life. From level 3 each new level brings a meteor shower: stay out of the lanes that flash red. Clear one unhurt for +25 and a rain of stars.
- Power-ups: heart (+1 life, 5 at most), magnet (pulls stars in for 6 s), shield (blocks one rock), slow (half speed for 5 s).
- Each run has three missions worth +30 each.
- The pause button, `P` or Esc pauses; the sound button on the title, pause and end screens, or `M`, turns sound on and off.

The best score, the five best runs, collected constellations and the sound setting are kept in the browser's `localStorage`.

## Run it locally

Open `game/index.html` in a browser, or serve the folder:

```
cd game
python3 -m http.server 8000 --bind 127.0.0.1
```

Adding `?demo` to the address lets the game play itself without the title screen (`&seed=`, `&t=`, `&fever=` and `&comet=` pick the moment), which is how the cover and the preview video were recorded.

## Files

| Path | What it is |
|---|---|
| `game/` | The game: `index.html` and `game.js`. One canvas, drawn and synthesized in code. No build step, no assets, no outside requests |
| `media/cover.png` | The cover image, 1280×720 |
| `media/gameplay.mp4` | A 10-second preview, 1280×720, no sound |
| `RECIPE.md` | How the game was made |

## Forkomos

This game is made for [Forkomos](http://heeon-macbookair.tail19d071.ts.net:3100/), a place to publish browser games made with AI tools, play them, and fork them. Its layout follows the [Forkomos starter template](https://github.com/HeewonChae/forkomos-starter), and the [creator docs](http://heeon-macbookair.tail19d071.ts.net:3100/docs) explain how to publish your own.

Code and art are released under the GPL-3.0 license (see `LICENSE`).
