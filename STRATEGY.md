# Strategy — Draw the Cutest Puppy

## What wins here

An AI vision judge compares images pairwise and picks the cuter one at
first glance. Cuteness at first glance is the top criterion, then craft,
originality and fit to the theme. So the whole entry is optimised for one
thing: an instant "aww" in the first half-second.

## Design choices

- **One big face, centred, filling the frame.** The puppy's head is ~45% of
  the image width, so the face is unmissable even at thumbnail size.
- **Baby-schema features, exaggerated:** huge round dark eyes with white
  sparkle highlights, a small dark nose, a tiny mouth, pink blush cheeks,
  floppy ears that frame the face, and a pink tongue peeking out.
- **Asymmetry for character:** a brown patch over one eye and a pink bow on
  the opposite ear, so the puppy reads as one specific pup, not a generic
  clip-art dog.
- **Warm storybook palette:** cream sky, golden fur, soft green hill —
  warm and gentle, no harsh colours anywhere.
- **Context that supports the mood, not distracts:** sun, soft clouds,
  flowers, floating hearts and a red collar with a golden heart tag.
- **Clean vector-cartoon style:** flat colours with a soft dark outline and
  sub-pixel anti-aliasing, so the image stays crisp and readable at any size.

## Implementation

`main.ts` is a self-contained TypeScript rasterizer (Node 22, no
dependencies, no network). Every shape is a signed distance function
evaluated per pixel inside its bounding box; the PNG is encoded with
Node's built-in `zlib`. The program writes only `/output/entry.png`
(1024x1024, ~120 KB, well under the 1 MiB cap) and runs in under a second.
