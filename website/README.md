# Lab Atlas web page: source code (version 121)

This is the code of the Lab Atlas web page. The page is one HTML file that runs in the student's browser. There is no
server and no database behind it.

## What is here

| Folder or file | What it holds |
|---|---|
| `src/core/` | Page frame, navigation, saved researchers, search engine and shared state |
| `src/views/` | One folder per tab: landing, atlas, find, directory, graph, profile, experience, mentors, notes, dialogs |
| `src/styles/` | Colors, type and shared components |
| `src/legacy/` | Older code that is still loaded, such as the clinical view |
| `src/assets/` | Fonts, and the photo slots (empty here) |
| `build.mjs`, `build.manifest.json` | Joins the files above, in order, into one HTML file. Needs only Node.js, no packages |
| `licenses/` | Licenses of the outside work the page uses or adapts |

## What is not here

- **The data** (`src/data/`): it contains faculty names, work email addresses and profile text. Available on request.
- **The photographs and the Emory crest artwork**: these belong to Emory and others, so their slots are empty.

`node build.mjs` needs the data files, so it will not run from this copy alone. With the data and pictures in place, it
produces the version 121 page (one name in a code comment is changed here).

## What the page sends over the network

- **In normal use, nothing.** Its security policy (at the top of `src/core/shell.html`) only allows it to contact the server it
  is hosted on, and it sets no cookies.
- **Optional code that is switched off:** a sign-in server (`/api`, `/auth`), usage counts, and a search model loaded from the
  same server (`./models/`). None of these is set up or included.
- **Saved in the student's own browser:** starred researchers, "My experience" entries, outreach marks, "Know this lab?"
  answers and display settings.

## Outside work

No outside code library is loaded by the page.

- **Fonts:** TeX Gyre Adventor (GUST Font License) and IBM Plex Mono digits (SIL Open Font License), both embedded under the name
  "Atlas Text".
- **Animations:** several are ports of [React Bits](https://reactbits.dev) components, rewritten without React (MIT with Commons
  Clause, Copyright (c) 2026 David Haz). The smooth scrolling follows [Lenis](https://github.com/darkroomengineering/lenis) (MIT).
- **Search vectors:** made ahead of time with the bge-small-en-v1.5 model (MIT). The model is not included.
