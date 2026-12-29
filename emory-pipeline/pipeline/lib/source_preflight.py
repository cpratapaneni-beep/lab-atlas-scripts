"""Read-only local collector requirements; never launches code or reads secrets."""
from pathlib import Path
import shutil
import sys

from lib.remote import DEPRECATED_HOSTS
from lib.master_io import BASE


def interpreter(config):
    return config.get('python') or sys.executable


def requirements(name, config):
    root = Path(config.get('collector_root', ''))
    pubmed = name == 'publications' and config.get('collector') == 'pubmed'
    required = {
        'directories': [root / 'src/rescrape_atlas_descriptions.py'],
        'grants': [root / 'src/collect_nih_grants.py'],
        'publications': [root / 'emory_pubmed_scraper_v2.py', Path(config.get('names', ''))],
        'mentors': [root / 'build_v90.py'],
        'links': [root / 'scrape_v97.py', root / 'scrape_nonsom.py'],
    }[name]
    if pubmed:
        required = [Path(__file__).with_name('pubmed.py')]
    if name == 'grants' and config.get('collector') == 'reporter':
        required = [Path(__file__).with_name('nih_reporter.py')]
    if name == 'links' and 'collector_root' not in config:
        required = []  # every real settings file names it; a bare config has nothing to check
    elif name == 'links':
        # Portable seeds contain data; worker supplies scripts from the bundled tree.
        scripts = BASE / '_kili_src/lab-atlas-v96/run'
        required = [root / filename if (root / filename).is_file() else scripts / filename
                    for filename in ('scrape_v97.py', 'scrape_nonsom.py')]
        required.extend(root / filename for filename in ('sitemap_urls.txt', 'identity_review.csv'))
    if name == 'mentors':
        required.extend(Path(item['path']) for item in config.get('symposium_pdfs', [])
                        if not item.get('url') and not item.get('optional'))
    missing = [str(path) for path in required if not path.is_file()]
    executable = interpreter(config)
    if not Path(executable).is_file() and shutil.which(executable) is None:
        missing.append(executable)
    if name == 'publications' and not pubmed:
        audit = Path(config.get('audit_root', ''))
        if not audit.is_dir():
            missing.append(str(audit))
        commands = config.get('audit_commands', [])
        if not commands:
            missing.append('settings.toml: source.publications.audit_commands (reviewed audit/export argv required)')
        elif any(not isinstance(argv, list) or not argv or
                 any(not isinstance(arg, str) for arg in argv) for argv in commands):
            missing.append('settings.toml: source.publications.audit_commands (invalid argv arrays)')
    return missing


def preflight(name, config):
    if config['host'].casefold().rstrip('.') in DEPRECATED_HOSTS:
        return {'readiness': 'blocked', 'missing_inputs': [],
                'detail': f'{name}: host {config["host"]} is DEPRECATED / DO NOT USE'}
    if config['host'] != 'local':
        return {'readiness': 'remote', 'missing_inputs': [],
                'detail': 'Remote inputs not checked; no host contacted'}
    missing = requirements(name, config)
    return {'readiness': 'missing inputs' if missing else 'ready', 'missing_inputs': missing,
            'detail': f'{name}: missing inputs: ' + '; '.join(missing) if missing else f'{name}: ready'}
