"""Choose what comes over from a Meytal (מיטל) export and write import.json.

usage: python3 -I scripts/meytal/select.py <export dir> <since YYYY-MM-DD> <out json> [<until YYYY-MM-DD>]

The export is the JSON the garage's old program was read into (customers.json,
vehicles.json, visits_<year>.json, see its README). import.json has the shape
scripts/ricbi/import-ricbi.mjs reads, so one importer writes both.

Rules (agreed 2026-12-01, the same as Ricbi's):
- customers: not the walk-in "מזדמן", must have a phone and own a car;
  same name + same phone (compared as the app compares them) merge into one.
- cars: every car of an imported customer. A car whose owner is not imported
  (no phone) still comes if it has a visit in range, on its own, without an owner.
- history: visits from <since> on that name a plate. Counter sales (no plate) stay out.
- <until>: the last day the old program was the garage's only one. A garage
  that kept it running beside this app (אי-תן: first ticket here 2026-10-28, Meytal on
  to 2026-11-30) has those visits as its own tickets already; bringing them
  too would show each one twice in a car's history.
"""
import glob, json, os, re, sys, collections

SRC, SINCE, OUT = sys.argv[1:4]
UNTIL = sys.argv[4] if len(sys.argv) > 4 else '9999-12-31'
load = lambda f: json.load(open(f, encoding='utf-8-sig'))
name_key = lambda n: re.sub(r'\s+', ' ', (n or '').strip()).lower()
digits = lambda p: re.sub(r'\D', '', p or '')
plate_key = lambda p: re.sub(r'[^0-9a-zא-ת]', '', (p or '').lower())
iso = lambda d: f'{d[6:10]}-{d[3:5]}-{d[0:2]}' if d else ''   # dd/mm/yyyy
stats = collections.Counter()

# ---- customers, merged on name + phone ----
by_key, customer_of = {}, {}            # merge key -> customer, account -> merge key
for c in load(f'{SRC}/customers.json'):
    if name_key(c['name']) in ('מזדמן', ''):
        stats['customer: walk-in / no name'] += 1
        continue
    phone = next((p.strip() for p in (c['mobile'], c['phone']) if digits(p)), '')
    if not phone:
        stats['customer: no phone'] += 1
        continue
    key = (name_key(c['name']), digits(phone))
    other = [p.strip() for p in (c['phone'], c['mobile']) if digits(p) and digits(p) != digits(phone)]
    if key in by_key:
        m = by_key[key]
        stats['customer: merged into another (same name + phone)'] += 1
        m['legacy_ids'].append(c['account'])
        m['id_number'] = m['id_number'] or c['tax_id']
        m['city'] = m['city'] or c['city']
        m['other_phones'] += [p for p in other if p not in m['other_phones']]
    else:
        by_key[key] = dict(legacy_ids=[c['account']], name=c['name'].strip(), phone=phone,
                           other_phones=other, email='', id_number=c['tax_id'],
                           city=c['city'].strip(), address='')
    customer_of[c['account']] = key

# ---- visits: every file holds a few of the years before it, so the same visit
#      appears more than once. The later file's copy wins. ----
visits = {}
for f in sorted(glob.glob(f'{SRC}/visits_*.json'), key=lambda f: os.path.basename(f).lstrip('visits_0')):
    for v in load(f):
        visits[(v['date'], v['invoice'], v['customer_account'], v['plate'])] = v
stats['visit: distinct in export'] = len(visits)

in_range = []
for v in visits.values():
    if iso(v['date']) < SINCE:
        stats['visit: older than cutoff'] += 1
    elif iso(v['date']) > UNTIL:
        stats['visit: after the garage moved here (its own tickets)'] += 1
    elif not plate_key(v['plate']):
        stats['visit: no plate (counter sale)'] += 1
    else:
        in_range.append(v)
plates_with_history = {plate_key(v['plate']) for v in in_range}

# ---- cars ----
cars, ownerless = {}, {}
for car in load(f'{SRC}/vehicles.json'):
    k = plate_key(car['plate'])
    if not k:
        continue
    row = dict(plate=car['plate'].strip(), manufacturer=car['manufacturer'].strip(),
               model=car['model'].strip(), year=car['year'].strip(), km=car['odometer'].strip())
    key = customer_of.get(car['owner_account'])
    if key:
        cars[k] = dict(row, owner=key)
    elif k in plates_with_history:
        ownerless[k] = row
        stats['car: owner not imported, comes alone (has history)'] += 1
    else:
        stats['car: owner not imported, no history - left out'] += 1

# customers are kept only if they own an imported car
owners = {c['owner'] for c in cars.values()}
stats['customer: no car'] = sum(1 for k in by_key if k not in owners)
customers = {k: v for k, v in by_key.items() if k in owners}

# ת״ז / company number is unique per garage: the first holder keeps it.
seen_ids = set()
for v in customers.values():
    n = digits(v['id_number'])
    if len(n) < 5 or n in seen_ids:
        if v['id_number']:
            stats['customer: id number dropped (blank-ish or held by another)'] += 1
        v['id_number'] = ''
    else:
        seen_ids.add(n)
        v['id_number'] = n
    v['kind'] = 'business' if re.search(r'בע"?מ', v['name']) or re.fullmatch(r'5\d{8}', v['id_number']) else 'private'

# ---- visits become history cards ----
def line(description, qty, price):
    return dict(kind='item', sku='', description=description, qty=qty, unit_price=price,
                discount_pct=0, line_total=round(qty * price, 2))

numbers = collections.Counter(v['invoice'] for v in in_range if v['invoice'])
used = collections.Counter()
cards = []
for v in sorted(in_range, key=lambda v: (iso(v['date']), v['invoice'])):
    k = plate_key(v['plate'])
    if k not in cars and k not in ownerless:
        stats['visit: car not in vehicles list (car made from the plate)'] += 1
    # The labour is the export's last line, "עבודה" (the old program kept only
    # a sum). It stays a line: the app's history page lists lines, not labour.
    lines = [line(i['item'] or '-', i['qty'], i['price']) for i in v['items']]
    missing = round((v['grand_total'] or 0) - sum(l['line_total'] for l in lines), 2)
    if abs(missing) >= 0.01:
        # the old program kept the parts total but some of its lines were lost
        # in the export; one line makes the visit come to what was charged
        at = len(lines) - 1 if lines and lines[-1]['description'] == 'עבודה' else len(lines)
        lines.insert(at, line('חלפים (ללא פירוט במערכת הקודמת)', 1, missing))
        stats['visit: parts total without all its lines (line added)'] += 1
    # The invoice number is the old system's number for the visit; a few repeat
    # across years, so a repeat gets a suffix to stay one key per visit.
    number = v['invoice'] or f'{iso(v["date"]).replace("-", "")}'
    used[number] += 1
    if numbers[v['invoice']] > 1 or not v['invoice']:
        number = f'{number}-{used[number]}'
    key = customer_of.get(v['customer_account'])
    cards.append(dict(number=number, date_in=iso(v['date']), date_out='', plate=v['plate'].strip(),
                      km=v['odometer'], title=v['description'] or 'טיפול',
                      customer=list(key) if key in customers else None,
                      customer_name=v['customer'].strip(), phone='',
                      invoice='', lines=lines))

out = dict(customers=[dict(v, key=list(k)) for k, v in customers.items()],
           cars=[dict(c, owner=list(c['owner'])) for c in cars.values()],
           ownerless_cars=list(ownerless.values()),
           cards=cards, suppliers=[])
json.dump(out, open(OUT, 'w'), ensure_ascii=False)
for k in ('customers', 'cars', 'ownerless_cars', 'cards'):
    print(f'{k}: {len(out[k])}')
print('lines:', sum(len(c['lines']) for c in cards))
print('cards whose customer is not imported:', sum(1 for c in cards if c['customer'] is None))
print('cars with history:', len({plate_key(c["plate"]) for c in cards}))
print('total before VAT:', round(sum(sum(l['line_total'] for l in c['lines']) for c in cards)))
for k, v in sorted(stats.items()):
    print(f'  {k}: {v}')
