# Aquadraw

Kids draw a fish on paper, take a photo, and the fish swims in a virtual aquarium.
Tap the screen and the fish swim towards that spot for a few seconds.

## Run it

```bash
npm install
npm run dev
```

Open the "Network" URL that Vite prints on your phone (same Wi-Fi). The photo button
opens the camera directly on phones.

## How it works

- `src/extract.ts`: cuts the fish out of the photo. Finds ink (dark strokes or colour),
  seals small gaps in the outline, then floods the paper from the edges of the box.
  Whatever the flood can't reach is the fish, so outline-only drawings work too.
- `src/capture.ts`: photo screen with the adjustable box, preview and the ⇄ flip button.
- `src/aquarium.ts`: Three.js 3D scene (sand with animated caustics, rocks, swaying
  seaweed, light rays, bubbles, water surface and water line, fog for depth). Tap the
  water line to drop food; drag a fish above the water line to remove it.
- `src/ocean.ts`: open sea floor with dunes, 3D coral reefs, and distant schools of fish. Each fish is a paper-cutout plane whose
  tail bends sideways as it swims, and it turns in 3D. Tapping casts a ray into the
  tank and the fish swim to that spot for 3 seconds.

## Test the extraction on images

```bash
npx tsx scripts/test-extract.ts "example.png" out/            # whole image
npx tsx scripts/test-extract.ts "example.png" out/ 0.2,0.1,0.75,0.75  # crop box x,y,w,h (0..1)
```
