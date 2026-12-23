# Lab Atlas: data collection scripts and web page code

These are the scripts the Lab Atlas team uses to collect and check the public information shown in Emory
Lab Atlas. They run on our own computers. The website itself never runs them and never contacts these
sources. It is one static HTML file built from their output. Its code is in [`website/`](website/).

Other people's tools and resources connected to the project are listed in [`OUTSIDE_TOOLS.md`](OUTSIDE_TOOLS.md).

For the overall picture, see the flow chart in `docs/lab_atlas_flow.pdf`.

## Sources we collect from

Every source is a public web page or public API. No logins, private records or student records are used.

| Source | Web address | What we take | Script |
|---|---|---|---|
| PubMed (NCBI E-utilities) | https://pubmed.ncbi.nlm.nih.gov, https://eutils.ncbi.nlm.nih.gov | Paper titles, years, journals and author affiliations, for papers by Emory authors | `scripts/pubmed/` |
| NIH RePORTER | https://reporter.nih.gov, https://api.reporter.nih.gov | Active NIH grants: titles, amounts, end dates and project links | `scripts/nih_reporter_verify.py` |
| GDBBS graduate program directories | https://biomed.emory.edu | Which faculty are members of each PhD program | `scripts/gdbbs_scrape.py`, `scripts/collect_gdbbs.js`, `scripts/bcdb_scrape.py` |
| Undergraduate research symposium abstract books | https://college.emory.edu/undergraduate-research/research-support/symposia.html (current books). The 2007 to 2019 books were on the Undergraduate Research Programs' issuu page (`issuu.com/emoryundergraduateresearchprograms`), which is no longer online | Mentor name, year, program and project title. Student names are not kept. | `scripts/symposium_scrape.py` |
| Emory College honors theses (ETD repository) | https://etd.library.emory.edu | Advisor, year, department and thesis title. Student names are not kept. | `scripts/etd_honors.py` |
| Emory faculty profile pages | https://med.emory.edu, https://sph.emory.edu, https://www.nursing.emory.edu, https://college.emory.edu, https://winshipcancer.emory.edu, https://www.choa.org, https://www.emoryhealthcare.org | Names, titles, departments, profile links and research descriptions | Read into the source data before these scripts; checked by `scripts/audit_atlas.py` |
| Humanities, arts and social science faculty pages | the Emory College department sites, such as https://english.emory.edu and https://history.emory.edu; https://app.oxford.emory.edu; https://candler.emory.edu | Names, titles, emails, research descriptions and listed works of current faculty | `scripts/ecas_humanities/scrape_humanities.py` |
| OpenAlex | https://openalex.org | Titles and years of books and articles by humanities faculty | `scripts/ecas_humanities/enrich_openalex.py` |
| National Endowment for the Humanities | https://catalog.data.gov ("NEH grant data") | Awards made to Emory since 1990 | `scripts/ecas_humanities/neh_awards.py` |
| Publication metadata | https://europepmc.org, https://www.crossref.org, https://orcid.org | Titles and years for papers not in PubMed | Used for publications collected before the PubMed refresh |

All requests are plain HTTPS requests for public data, made slowly: at most 3 a second to NCBI, and 1 to 2 a second to
any one Emory site. Responses are cached, so a page is not downloaded twice.

## What each script does

Every script also explains itself at the top of the file (`python3 <script> --help`). "Contacts the web" means the
script downloads public pages; the others work only on files already on our computer.

### Publications (`scripts/pubmed/`)

The steps run in this order.

| Script | What it does | Contacts the web |
|---|---|---|
| `names.py` | Shared helper. Splits a researcher's name into surname and first name, and builds the PubMed search for "this name, at Emory". | No |
| `prep.py` | Step 0. Lists every researcher to search for, the PubMed papers already on file for each, and undergraduate mentors who have no profile yet. | No |
| `search.py` | Step 1. Runs one PubMed search per person (name + Emory affiliation). It can pick up where it stopped, and makes at most 3 requests a second, NCBI's limit. | Yes, NCBI |
| `fetch.py` | Step 2. Downloads the full PubMed record of each candidate paper: title, year, journal, and every author's name and affiliation. It can pick up where it stopped. | Yes, NCBI |
| `verify.py` | Step 3. Keeps a paper only if one of its authors is this person by name **and** that author's own affiliation is Emory or a partner, so namesakes elsewhere are dropped. | No |
| `disambig.py` | Step 4. Two Emory people can share a name. When their papers carry different middle initials, it keeps only the set that matches the papers already on file, and adds nothing when it can't tell them apart. | No |
| `merge.py` | Step 5. Adds the verified papers to the data. It never removes anything; it fills in missing PubMed links and years and updates co-author links. It also adds undergraduate mentors the first collection missed, if PubMed places them in an Emory department. | No |
| `link_mentors.py` | After step 5. Connects symposium mentoring records to the profiles `merge.py` just added. | No |
| `classify_new.py` | After step 5. Gives the newly added profiles a lab type from the same model, without changing anyone else's. | No |
| `years.py` | Looks up PubMed's own publication year for every paper on file, to correct years and catch links to papers that no longer exist. | Yes, NCBI |

### Grants, graduate programs and mentoring (`scripts/`)

| Script | What it does | Contacts the web |
|---|---|---|
| `nih_reporter_verify.py` | Downloads every NIH project held by an Emory or Children's organization for the current and previous fiscal years, matches each one to the right investigator, and rebuilds the funding figures. Prints a report of what changed. `--selftest` checks the logic offline. | Yes, NIH RePORTER |
| `gdbbs_scrape.py` | Reads each GDBBS PhD program's faculty directory and records which programs each investigator belongs to (full, affiliate or adjunct member). It can also load a roster file made by one of the browser helpers below. | Yes, biomed.emory.edu |
| `bcdb_scrape.py` | The same for one program at a time (BCDB by default, or `--program MMG` and so on). Standard library only. | Yes, biomed.emory.edu |
| `collect_gdbbs.js` | A browser-console version: paste it on biomed.emory.edu and it reads every program's directory and downloads the roster as `gdbbs.json`. Useful when a directory is built by JavaScript and a script can't read it. | Yes, from your browser |
| `gdbbs_all.js` | Another console helper that reads all ten programs in one paste and downloads one `gdbbs.json`. | Yes, from your browser |
| `gdbbs_console.js` | A console helper for the program page you are on; run it on each program's page. | Yes, from your browser |
| `bcdb_console.js` | A console helper for the BCDB faculty page only. | Yes, from your browser |
| `bcdb_probe.js` | A diagnostic: reports how the BCDB page is built so the extractor can be fixed. It collects no names. | No (reads the open page) |
| `symposium_scrape.py` | Reads the undergraduate research symposium abstract books (SURE, SIRE, spring and fall) and records, for each faculty mentor, the year, program and project title. **Student names are not kept.** | Yes, college.emory.edu and issuu.com |
| `etd_honors.py` | Reads Emory College honors theses in the ETD repository and records each thesis advisor with the year, department and title. **Student names are not kept.** It reads slowly (about one page a second) and stops if the site refuses. **As of December 2026 the site shows a CAPTCHA to automated clients, so the reading step no longer works; it needs an export from Emory Libraries instead.** | Yes, etd.library.emory.edu |
| `match_mentors.py` | Links mentors already on file to investigators added since, by unique name match. Run after adding people. | No |
| `honors_lists.py` | Adds honors-thesis advisors from lists that departments and faculty post themselves (`honors_lists.json`). No student names. Run after `match_mentors.py`. | No |

### Humanities, arts and social science faculty (`scripts/ecas_humanities/`)

Run them in this order.

| Script | What it does | Contacts the web |
|---|---|---|
| `scrape_humanities.py` | Reads the public faculty pages of Emory College's humanities, arts and social science departments, Oxford College and Candler School of Theology. Skips students, staff and alumni. **Lists of a professor's students are dropped before anything is saved.** | Yes, the sites above |
| `enrich_openalex.py` | Looks up each person's books and articles. An author counts only if the name matches, Emory is among their affiliations and their field fits. | Yes, openalex.org |
| `transform_and_validate.py` | Puts the records in the atlas format, joins people who are already there, removes sentences that name students or give phone numbers, and checks every record. Unclear same-name cases are listed for a person to review. | No |
| `inject.py` | Adds the records to the atlas data and builds each person's network: co-authored works, similar research and department links. | No |
| `neh_awards.py` | Matches National Endowment for the Humanities awards to the people named on them. | Yes, NEH's public award files |
| `common.py` | Shared helpers for names and roles. | No |
| `smoke.mjs` | Checks the humanities parts of a built page in a browser. | No |

### Refreshing the data (`pipeline/`)

| Script | What it does | Contacts the web |
|---|---|---|
| `run_all.py` | One command to refresh a source (`--only nih`, for example). It only reports what would change unless `--apply` is given. | Through the sources below |
| `sources/nih.py` | Active and recently ended NIH awards, reading six fiscal years so awards on extensions are kept. | Yes, api.reporter.nih.gov |
| `sources/pubmed.py`, `sources/faculty.py`, `sources/mentoring.py` | Refresh papers, faculty pages, and symposium and thesis records. | Yes, the matching sources above |
| `pack.py` | Packs the data for the page and validates it. | No |
| `vectors.py`, `vectors/embed.mjs` | Makes the numbers behind "search by meaning", on our own computer. | Only to download the open language model once |
| `classify.py` | Runs the lab-type classifier on refreshed data and reports what would change. | No |

### Checking and building (`scripts/`)

| Script | What it does | Contacts the web |
|---|---|---|
| `clean_atlas_data.py` | Fixes only errors that are certain from the data itself and logs every change: a degree run into a surname, a name in all capitals, the same person entered twice (from an explicit list, with the evidence). | No |
| `audit_atlas.py` | Checks the finished data for provable errors and exits with an error if it finds one, so a bad build can't slip through. Questions it can't settle, such as two people who might be namesakes, are listed for a person to review. | No |
| `build_atlas.sh` | Runs the checking steps in order: clean, verify NIH funding (or skip with `--no-nih`), classify lab type, write the department report, then audit. | Only through `nih_reporter_verify.py` |
| `verify.mjs` | Opens a finished page in a browser (desktop, phone, reduced motion) and checks every view, the search results, the funding figures, keyboard use, and that nothing is requested from outside. Needs Playwright. | No |
| `../tools/merge_people.py` | Joins two records of the same person, moving papers, awards and mentoring to the one that is kept. | No |
| `landing_images.py` | Puts photographs into the website's image slots from a local folder, embedding them so the page stays one file. | No |

### Lab-type classifier (`ml/`)

| Script | What it does | Contacts the web |
|---|---|---|
| `wetdry.py` | The classifier that labels each lab as bench work, mixed or computational, mainly from its paper titles plus profile text, grant titles, department and degrees. Trained on 400 hand-labelled investigators, tested on 400 more it never saw (91% accurate). | No |
| `apply_wetdry.py` | Writes the classifier's results into the data: the label, the confidence, and the evidence the website shows ("why this label"). | No |
| `department_report.py` | Summarizes the labels department by department and reports how often the model agreed with the hand labels in each. | No |
| `make_human_check.py` | Builds a blind spreadsheet so people who know Emory's labs can label a random sample themselves, without seeing the model's answers. | No |
| `human_check.py` | Scores those filled spreadsheets: how often people agree with the training labels, with each other, and with the model. | No |

`LABELLING_RUBRIC.md` is the written rule for what counts as each lab type. The training labels were assigned
by a model reading each record under that rubric; a person then checked a random 150 of them blind.

## Running them

Most scripts use only the Python standard library. The classifier needs NumPy, SciPy and scikit-learn;
`make_human_check.py` needs openpyxl.

```bash
python3 -m pip install -r requirements.txt
```

Each script describes its own use at the top of the file (`python3 <script> --help`). The usual order is:

1. **Collect:**
   - `scripts/pubmed/` (`prep` → `search` → `fetch` → `verify` → `disambig` → `merge`);
   - `nih_reporter_verify.py`;
   - `gdbbs_scrape.py`;
   - `symposium_scrape.py`;
   - `etd_honors.py`;
   - the `ecas_humanities/` scripts, in the order listed above.
2. **Check:** `clean_atlas_data.py`, then `audit_atlas.py`.
3. **Classify:** `ml/wetdry.py`.
4. **Check the finished page:** `scripts/verify.mjs`.

The `pipeline/` and `ecas_humanities/` scripts read and write the data files in `src/data/`, which are not in this repository.

`gdbbs_scrape.py` can use Playwright or the open-source Agent Reach tool if either is installed. Without
them it uses plain HTTPS.

## Not included here

- **The website's data and pictures.** The page's code is in [`website/`](website/), without the faculty data, photographs or
  Emory crest artwork. The data is available on request.
- **The collected data and the classifier's training labels**, apart from `honors_lists.json` (honors theses that
  departments and faculty list publicly: advisor, year, department, title and source). These are data files rather than scripts.
  They contain only public information about faculty, and are available on request.
- **The list of duplicate faculty records to merge** (`merge_pairs.json`), because it contains work email addresses.
- **Internal tools** for publishing new versions to our team's shared drive.

## Privacy

- **No credentials.** The scripts need no passwords, keys or accounts.
- **No student names.** Symposium books and theses list students, and the scripts drop them before
  anything is saved.
- **Nothing collected from students.** The website gathers nothing from the students who use it.
