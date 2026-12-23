# Outside tools and resources

Other people's work that we connected to, or kept beside, the Lab Atlas project. Software and models that are part of the web
page itself are listed in [`website/README.md`](website/README.md).

## Component library

| Resource | What it is | How we used it | License |
|---|---|---|---|
| [React Bits](https://github.com/DavidHDev/react-bits) | Animated components for React | Several animations on the version 121 page are ports of its components, rewritten without React | MIT with Commons Clause |

## Design guides for the AI assistant

These are written instructions that an AI assistant reads while working on a design. They are not part of the web page, and the
page does not load them.

| Resource | What it covers | License |
|---|---|---|
| [Impeccable](https://github.com/pbakaus/impeccable) | Design review: layout, type, color, accessibility | Apache 2.0 |
| [UI/UX Pro Max](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) | Searchable design guidelines, with its companion guides (brand, banner, slides, design systems, UI styling) | MIT |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill) | Avoiding generic-looking pages | MIT |
| [Design Motion Principles](https://github.com/kylezantos/design-motion-principles) | Animation and reduced motion | MIT |
| [Awesome Claude Design](https://github.com/VoltAgent/awesome-claude-design) | A collected list of design resources | MIT |
| Anti UI Slop, by [Uizze](https://uizze.com) | Avoiding generic-looking pages | Apache 2.0 |
| [Hallmark](https://github.com/Nutlope/hallmark) | Landing page design. Read after version 121 | MIT |
| [juliobsz/skills](https://github.com/juliobsz/skills) | Landing page design. Read after version 121 | MIT |
| [Oil Motion](https://github.com/oil-oil/oil-motion) | Animation. Read after version 121 | MIT |

## Data collection and testing

| Resource | What it is | How we used it | License |
|---|---|---|---|
| [Agent Reach](https://github.com/Panniantong/Agent-Reach) | Reads public web pages, through the Jina Reader service | Optional reader in `scripts/gdbbs_scrape.py`, for public faculty directories only | MIT |
| [Playwright](https://github.com/microsoft/playwright) | Runs a real browser from a script | Testing the page, and an optional reader in `scripts/gdbbs_scrape.py` | Apache 2.0 |
| [axe-core](https://github.com/dequelabs/axe-core) | Accessibility checker | Testing the page | MPL 2.0 |

## Assistant and connected accounts

- **Claude** (Anthropic): AI assistant used to help write the code and to label training data for the lab-type classifier.
- **Google Drive and Google Docs:** connected to the assistant for team documents, such as the flow chart. The web page does not
  use them.
