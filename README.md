# Sketchboard

A hand-drawn style whiteboard that runs entirely in the browser.

## Build it

```
npm install
npm run build
```

The finished site is in `dist/`.

## Run it

Serve `dist/` with any static web server, for example:

```
npx serve dist
```

Opening `dist/index.html` straight from the disk may not work, because browsers block some features there.

## Check it

`npm test` runs the checks for the drawing geometry and file handling.

## Fonts and libraries

Fonts in `public/fonts`: Assistant, Nunito and Excalifont (SIL Open Font License) and Comic Shanns (MIT).
Libraries: React, Rough.js and perfect-freehand (MIT). Icons follow the Tabler and Feather sets (MIT).
