## Tools

Claude Code with Claude Opus 5.5 built the game through its third version; Claude Code with Claude Fable 5.2 made it fill any window, play by touch and added constellations and perfect catches. Headless Chrome, driven by Playwright, play-tested it and recorded the cover and the preview video.

## Concept

Stars fall, you slide a basket under them, and you stay away from the rocks. That is the whole game, and everything else is there to make that one movement worth doing well for a few minutes: catches in a row multiply the score, a catch in the exact middle of the basket counts double, and those perfect catches rise back into the sky and light up a constellation one star at a time.

The feeling it goes for is a calm night sky that gets busy. A run starts with nothing but stars, and two minutes later you are threading between drifting rocks while red lanes warn of meteors. It should always be clear why you lost a life, and there should always be one more small thing to reach for: a mission, a place in the top five, the next constellation.

## Ideas

The game grew in layers, and each one answers a way the layer before went flat. Plain catching had no reason to take risks, so chains got a multiplier and a missed star breaks the chain. Rocks only took things away, so the Fever gauge gives them back: fill it with stars and for eight seconds every rock on screen and every rock that would have appeared is a star. Standing in one spot worked too well, so rocks drift sideways from level 3 and meteor showers force a move, always with a second of warning so they feel fair. A dash, three random missions per run and a saved top five give a run a shape beyond the score.

The newest layer came from the title. A game called Star Catcher let the stars vanish the moment they were caught. Now a perfect catch sends the star back up to the next dot of a constellation, and a finished constellation stays collected between runs. Lighting a dot for every catch was tried first: a good run finished seven of the eight in forty seconds and the bonus swamped the score, so only perfect catches count. That also gave the perfect catch a purpose beyond double points.

Dropped along the way:

- A basket that jumps to the finger or the mouse. It made the dash pointless and meteor showers trivial by touch. The basket now chases the pointer quickly, and a tap far from it is a dash.
- A fixed 3:4 canvas with bars around it. On a phone the text was too small and the bars wasted the screen.
- A legend of every item on the title screen. Five short lines with drawn icons say enough; the rest is learned by catching things.
- Fall speed that kept growing with time. After two minutes nothing could be read. Speed now levels off, and the later levels get harder through more rocks and longer showers.

What could come next: constellations that grant something while they are lit, a second basket shape with a wider perfect zone and a slower dash, a daily seed so two people can compare the same sky, and music that adds a voice with each multiplier step.

## Game flow

The title screen runs over a silent demo in which the game plays itself. A tap, a click or Space starts a run with three lives. For the first seconds a card shows the run's three missions, and on the very first run one line explains moving and then dashing. No rocks fall for the first four seconds.

The player moves the basket along the bottom. Stars give 1 point, gold stars 5 and fall faster, and shooting stars 10 as they cross the field bouncing off its sides. Every tenth catch in a row raises the multiplier by one, up to x5; a star that reaches the ground resets the chain. A catch on the gold notch in the middle of the basket is perfect: double points, more Fever charge, and a star for the constellation. A rock costs a life, breaks the chain and drains some Fever. Now and then a power-up falls: a heart, a magnet, a one-hit shield or a slow-down.

A level lasts twenty seconds. Things fall faster and closer together at first and level off after about two minutes, while the share of rocks climbs for the first minute and a half. From level 3 every new level opens with a meteor shower: two to four waves in which two or three of six lanes flash red for a second before a fast meteor comes down each. Getting through unhurt gives 25 points and two seconds of nothing but stars.

The run ends when the last life is lost. The end screen shows the score, the best score, the longest chain, the perfect catches, the constellations collected so far, the missions and the five best runs kept on this device. A tap or Space starts again.

## Implementation tips

Everything is one canvas and one script, about 1,600 lines, with no assets: shapes are canvas paths and sounds are short oscillator notes.

**Filling the window.** The game is laid out in its own units, not pixels. `fitCanvas` picks a scale so that at least 360×640 units fit, lets the field grow to at most 600×860, and centres it; the sky is drawn over the whole window and the area outside the field is dimmed. `W` and `H` therefore change on `resize`, so nothing stores a position that depends on them for long: meteor warnings keep a lane number, background stars and constellation points keep fractions, and items are clamped back inside when the field shrinks. Menus are laid out for the 640-unit height and centred on taller fields. If you add text, use the `text` helper with a maximum width; it shrinks the font instead of running off a narrow phone.

**One input model.** The pointer sets a target and the basket chases it at `POINTER_SPEED`; the keyboard moves it directly and clears the target. A press farther than `DASH_TAP_DIST` from the basket dashes, and a dash toward the pointer stops on it. Change those two numbers together: if the chase is as fast as the dash, the dash means nothing again.

**Sound on phones.** Browsers, iOS Safari above all, only start audio inside an input handler, but the sounds here are triggered from the game loop. Every pointer and key event therefore creates or resumes the audio context and plays one silent sample, which also recovers a context the system suspended.

**Fair randomness.** Gameplay uses a small seeded generator and effects use `Math.random`, so `?demo&seed=7&t=54.5&fever=0.9&comet=2.5` replays the same moment for a recording without the particles changing the outcome. The demo player scores every position along the bottom by what will land there and when, and is the same code that runs behind the title.

**Balance in one place.** `fallSpeed`, `spawnGap` and the rock chance in `pickKind` are the whole difficulty curve. Constellations are plain data in `SKY`: a name, points as fractions of a box, and pairs of point indexes to join, so adding one is a single line.
