# Mesh Compare

A private mesh comparison workspace that runs entirely in the browser. Drop in any number of meshes and the app creates an adaptive grid for side-by-side inspection.

**Live:** [mesh-compare.codemonkey.ro](https://mesh-compare.codemonkey.ro)

![Mesh Compare comparing apples and a vase](public/og.png)

## Features

- Drag and drop multiple binary or ASCII STL, PLY, and OBJ files
- PLY vertex colors and OBJ materials/textures (select the OBJ, MTL, and image files together)
- Adaptive layouts: 2 files become 2 columns, 4 become 2×2, and 8 become 3×3 with an add-file slot
- Manual one-, two-, three-, or four-column layouts
- Synchronized or independent orbit cameras; enabling sync keeps each view's current angle and mirrors subsequent orbit, pan, and zoom movement
- Solid and wireframe rendering
- Per-mesh metadata, reset, and removal controls
- Total surface area per mesh (mm², assuming millimetre units)
- Color statistics for colored meshes (vertex-color PLY, textured OBJ): a shared palette of 2–20 colors, fitted with area-weighted k-means in CIELAB across all loaded colored meshes, with each mesh's area and share per color and an optional view that paints each surface in its palette color. A redness mode instead splits surface into "pink" and "other" at a fixed CIELAB a* threshold (default 25), which is reproducible across scans
- Built-in demo models (generated in the browser) to try the grid, sync, and color statistics without your own files
- No upload, account, analytics, or backend

## Development

Requires Node.js 22.19 or newer (24 recommended).

```sh
npm install
npm run dev
```

Run the checks and create a production build with:

```sh
npm test
npm run build
```

## Deployment

The app is a static-assets-only Cloudflare Worker. `wrangler.jsonc` serves the `dist` directory and attaches the `mesh-compare.codemonkey.ro` custom domain. To deploy from your machine:

```sh
npx wrangler login
npm run deploy
```

For a fork, change `name` and `routes` in `wrangler.jsonc` to your own Worker name and domain, or remove `routes` to use a `workers.dev` address.

## Privacy

Mesh files are parsed and rendered locally with Three.js. Their contents are never transmitted by this application.

## Issues and pull requests

This is a personal project, not a collaborative one. Issues and pull requests are welcome, but I decide what fits and may close them without merging. You are free to fork it under the license below.

## License

Copyright 2026 Cristian Vat.

Licensed under the [Apache License 2.0](LICENSE).
