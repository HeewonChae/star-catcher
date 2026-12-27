## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Start or play again | `Space`, `Enter` or click | Tap |
| Move the basket | `←` `→`, `A` `D` or move the mouse | Drag |
| Dash | `Shift`, double-tap a direction, or click far from the basket | Tap far from the basket |
| Pause | `P`, `Esc` or click the pause button | Tap the pause button |
| Resume | `P`, `Esc`, `Space`, `Enter` or click | Tap |
| Sound on or off | `M`, or click the sound button when not playing | Tap the sound button when not playing |

## Tools

Claude Code (Opus 5.5 and Fable 5.2, high effort), Playwright

## Prompt

Make a browser game where stars fall from a calm night sky and the player slides a basket to catch them and avoid rocks. It should start quiet, get busy within two minutes, and always make clear why a life was lost.

- Three lives. A rock costs one and breaks the chain. A missed star also breaks the chain.
- Stars, faster gold stars and bouncing shooting stars give rising points. Every ten catches in a row raise the multiplier, up to x5.
- A catch in the exact middle of the basket is perfect: double points and one more star lit in a constellation. Finished constellations stay collected.
- Catches fill a Fever gauge. When full, rocks become stars for a few seconds.
- Power-ups: heart, magnet, one-hit shield and slow-down.
- A dash with a clear purpose: the basket chases the pointer, and a far tap dashes.
- Levels are short. Speed rises and then levels off, while rocks become more common. Later, rocks drift and levels open with meteor showers that flash a warning in their lanes.
- Each run has three random missions. Keep the five best runs on the device.

Use one canvas and one script, with drawn shapes and generated sounds, no asset files. Fill any window, keep the run going on resize, and support touch, mouse and keyboard.

## Tips

- **Window:** `fitCanvas` sets the scale and field size, so `W` and `H` change on resize. Store lanes or fractions, not positions. Use the `text` helper with a maximum width.
- **Dash:** a basket that jumped to the pointer made dashing pointless. Tune `POINTER_SPEED` and `DASH_TAP_DIST` together.
- **Phone sound:** iOS only starts audio inside an input handler, so `unlockAudio` runs on input events.
- **Difficulty:** `fallSpeed`, `spawnGap` and the rock chance in `pickKind` form the curve. Endless speed growth was dropped because the screen became unreadable.
- **Constellations:** they are plain data in `SKY`. Lighting a dot for every catch swamped the score, so only perfect catches count.
- **Repeatable recordings:** gameplay uses a seeded generator and effects use `Math.random`, so `?demo&seed=7&t=54.5` replays a moment.
- **Dropped:** a fixed 3:4 canvas, which wasted phone screens, and a full item legend on the title screen.
- **To try next:** constellations that grant powers, a basket with a wider perfect zone and slower dash, a daily seed, and music that grows with the multiplier.
