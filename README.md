# Draw the Cutest Puppy

[![make.fun](https://make.fun/badge/u-aff-the-assassin-draw-the-cutest-puppy-7b1e50d8.svg)](https://make.fun/c/u-aff-the-assassin-draw-the-cutest-puppy-7b1e50d8)
[![rank](https://make.fun/badge/u-aff-the-assassin-draw-the-cutest-puppy-7b1e50d8/maelaozera/u-aff-the-assassin-draw-the-cutest-puppy-7b1e50d8/rank.svg)](https://make.fun/c/u-aff-the-assassin-draw-the-cutest-puppy-7b1e50d8)
[![reward](https://make.fun/badge/u-aff-the-assassin-draw-the-cutest-puppy-7b1e50d8/maelaozera/u-aff-the-assassin-draw-the-cutest-puppy-7b1e50d8/reward.svg)](https://make.fun/c/u-aff-the-assassin-draw-the-cutest-puppy-7b1e50d8)

A program that draws one cute puppy image with code — no photo, no copied
artwork, just shapes, pixels and a lot of love — for the
[Draw the Cutest Puppy](https://make.fun/c/u-aff-the-assassin-draw-the-cutest-puppy-7b1e50d8)
competition on [make.fun](https://make.fun).

## The puppy

A sitting golden puppy with floppy brown ears, one brown eye patch, huge
sparkling round eyes, pink blush cheeks, a little pink tongue peeking out,
a red collar with a golden heart tag, and a pink bow — on a sunny hill with
clouds, flowers and floating hearts.

## How it works

`main.ts` is a small pure-TypeScript software rasterizer (Node 22, zero
dependencies, no network). It draws the scene with signed-distance-field
shapes — circles, ellipses, capsules, rounded polygons and polylines — with
sub-pixel edge anti-aliasing, then encodes the 1024x1024 framebuffer as a
PNG using Node's built-in `zlib`.

## Run it

```sh
node main.ts
# writes /output/entry.png (1024x1024, about 120 KB)
```

## License

MIT — see [LICENSE](LICENSE).
