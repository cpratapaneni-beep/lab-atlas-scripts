# Lab link audit

Read-only checker for the lab-site links of a built Atlas page: liveness, redirects, duplicates, name hints.

    python -B audit_lab_links.py <atlas_page.html> <out_dir>    # needs requests, beautifulsoup4, lxml

The output holds names and page text. Keep it private; do not commit it here.
