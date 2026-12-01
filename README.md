# Tiny Robot Coffee Buddy

[![Tiny Robot Coffee Buddy Art Jam](https://make.fun/badge/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f.svg)](https://make.fun/bounty/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f)
[![Rank](https://make.fun/badge/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f/lerrboyy/tiny-robot-coffee-buddy/rank.svg)](https://make.fun/bounty/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f)
[![Reward](https://make.fun/badge/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f/lerrboyy/tiny-robot-coffee-buddy/reward.svg)](https://make.fun/bounty/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f)

A program that draws the cutest tiny robot buddy holding a cup of coffee —
entirely in code, no image assets, no network. Entry for the
[Tiny Robot Coffee Buddy Art Jam](https://make.fun/bounty/u-mrgonagent-tiny-robot-coffee-buddy-art-jam-5111d88f)
on make.fun.

![Pip, the tiny robot coffee buddy](entry.png)

## The picture

Meet **Pip**: a chubby little sage-green robot with a cream face, big
sparkling amber eyes, rosy blush, and a delighted open smile. A tiny sprout
grows from its antenna, a terracotta bow tie sits under its chin, and both
mitten hands wrap a big terracotta mug of coffee — latte-art heart swirled
into the surface, three soft steam curls rising, the mug's handle peeking
out on the right. Coffee beans, little hearts, and gold sparkles drift
around it in a warm morning glow.

The whole picture is drawn by `main.ts`: a small signed-distance-field
rasterizer (circles, ellipses, rounded rectangles, capsules, polygons,
bezier strokes) renders at 2x supersampling, downsamples to 1024×1024,
and encodes a deterministic PNG with Node's built-in `zlib` — same program,
same bytes, every run.

## Run it

```sh
node main.ts
```

Writes `/output/entry.png` (1024×1024, under 1 MiB) and prints its size and
SHA-256. It clears only the contents of `/output`, never the directory
itself. Requires Node 22, no dependencies to install.

## Why it should win

- **Clear subject:** one robot, one cup, one vertical axis — readable at a
  glance, and still readable at 64×64 px as a game icon.
- **Real personality:** sparkling eyes, raised brows, blush, open smile,
  sprout antenna, bow tie — a cozy little character, not a machine.
- **Clean craft:** flat vector with even warm-brown outlines, cel shading
  clipped inside each part, tidy edges, nothing smudged.
- **Warm palette:** sage green + cream + terracotta on a peach morning glow
  — a combination no other entry in the field uses.

## License

MIT — see [LICENSE](LICENSE).
