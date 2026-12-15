#!/usr/bin/env python3
"""Een geteste, werkende versie van de kiosk-pc-pakketten bewaren.

Gebruik (vanuit FDP-main):  python3 tools/save_stable.py 2026.12.15-4 "Getest op Amsterdam Copy 1"

Kopieert de mappen die in de pakketten zitten (kiosk-installer, kiosk-terugknop,
direct-printen, update) naar tools/stable/<versie>/ en schrijft meta.json.
De Admin-pagina toont deze versies onder "Werkende versies", zodat je altijd
terug kunt naar een versie die werkte. Daarna committen en deployen.
"""
import json, os, shutil, sys, datetime

here = os.path.dirname(os.path.abspath(__file__))
if len(sys.argv) < 2:
    sys.exit('Gebruik: save_stable.py <versie> ["opmerking"]')
version = sys.argv[1]
note = sys.argv[2] if len(sys.argv) > 2 else ''
if not all(c.isalnum() or c in '.-' for c in version):
    sys.exit('Ongeldige versie: alleen letters, cijfers, punt en streepje.')
target = os.path.join(here, 'stable', version)
if os.path.exists(target):
    sys.exit('Bestaat al: ' + target)
os.makedirs(target)
for folder in ['kiosk-installer', 'kiosk-terugknop', 'direct-printen', 'update']:
    shutil.copytree(os.path.join(here, folder), os.path.join(target, folder))
meta = {'version': version, 'date': datetime.date.today().isoformat(), 'note': note}
with open(os.path.join(target, 'meta.json'), 'w', encoding='utf-8') as f:
    json.dump(meta, f, ensure_ascii=False, indent=2)
    f.write('\n')
print('Bewaard:', target)
