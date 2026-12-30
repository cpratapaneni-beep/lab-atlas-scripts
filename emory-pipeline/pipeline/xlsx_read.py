"""Read cell values from manual-link XLSX files using only the standard library."""
import posixpath
import re
import zipfile
import xml.etree.ElementTree as ET

NS = {'m': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
      'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'}


class Sheet:
    def __init__(self, rows):
        self.rows = rows

    def iter_rows(self, values_only=True):
        if not values_only:
            raise ValueError('Only value iteration is supported')
        return iter(self.rows)


def load_workbook(path, read_only=True):
    with zipfile.ZipFile(path) as archive:
        shared = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            shared = [''.join(n.itertext()) for n in ET.fromstring(archive.read('xl/sharedStrings.xml'))]
        relationships = {r.get('Id'): r.get('Target') for r in ET.fromstring(archive.read('xl/_rels/workbook.xml.rels'))}
        sheets = {}
        for sheet in ET.fromstring(archive.read('xl/workbook.xml')).findall('m:sheets/m:sheet', NS):
            target = relationships[sheet.get('{' + NS['r'] + '}id')]
            target = target.lstrip('/') if target.startswith('/') else posixpath.normpath(posixpath.join('xl', target))
            rows = []
            for row in ET.fromstring(archive.read(target)).findall('m:sheetData/m:row', NS):
                cells = {}
                for cell in row:
                    address = cell.get('r', '')
                    match = re.match(r'[A-Z]+', address)
                    if not match:
                        raise ValueError(f'Invalid XLSX cell address: {address}')
                    column = 0
                    for letter in match.group():
                        column = column * 26 + ord(letter) - ord('A') + 1
                    kind = cell.get('t')
                    value = cell.findtext('m:v', default='', namespaces=NS)
                    if kind == 'inlineStr':
                        inline = cell.find('m:is', NS)
                        value = ''.join(inline.itertext()) if inline is not None else ''
                    elif kind == 's':
                        value = shared[int(value)]
                    cells[column - 1] = value or None
                rows.append(tuple(cells.get(i) for i in range(max(cells, default=-1) + 1)))
            width = max(map(len, rows), default=0)
            sheets[sheet.get('name')] = Sheet([r + (None,) * (width - len(r)) for r in rows])
        return sheets
