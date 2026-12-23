# Sketchboard

A hand-drawn style whiteboard that runs in the browser. Drawing together in live rooms also needs a free online database (below).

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

## Switch on live rooms

Rooms use a Firebase Realtime Database, so there is no server to write or run.

1. At https://console.firebase.google.com create a project (the free Spark plan is enough).
2. Open Build > Realtime Database, choose Create Database, pick a location and "locked mode".
3. On the Rules tab, replace everything with the contents of `database.rules.json` and publish.
4. Copy the database address from the Data tab into `.env`, after `VITE_DATABASE_URL=`.
5. Build again and put `dist/` online at an https address.

How it works: each element is stored on its own and the last change to it wins. Drawings, names and pointers are
encrypted in the browser with a key that is only in the room link, so the database can't read them. Anyone with the
link can edit. The rules stop people listing rooms, but there is no sign-in, so anyone who finds the database address
could create rooms and use up the free allowance (100 people at once, 1 GB stored, 10 GB downloaded a month).
Rooms are never deleted by themselves; remove old ones in the Firebase console.

## Check it

`npm test` runs the checks for drawing geometry, files, undo and room encryption.

## Fonts and libraries

Fonts in `public/fonts`: Assistant, Nunito and Excalifont (SIL Open Font License) and Comic Shanns (MIT).
Libraries: React, Rough.js and perfect-freehand (MIT), Firebase (Apache 2.0). Icons follow the Tabler and Feather sets (MIT).
