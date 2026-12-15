"""Builds doors.json from the Floor Decor Shopify store (public products.json, no key needed).

Every interior door (product_type "Врати" / "Врати с интарзии", no entrance doors) and every colour variant
with its own photo. The door is found in each photo (scripts/door_box.py) and cut out by Shopify's own CDN
(crop=region…), so the page and /api/render load the exact cut-out straight from floor-decor.bg.

    python3 scripts/import_floordecor.py            # ~10 000 photos, ~10 min
Needs Pillow and numpy.
"""
import json, os, re, sys, io, time, urllib.request, urllib.parse, concurrent.futures as cf
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
from door_box import detect_img

SHOP = 'https://floor-decor.bg'
OUT = os.path.join(os.path.dirname(__file__), '..', 'doors.json')
TYPES = {'Врати', 'Врати с интарзии'}
PROBE_W = 400   # width of the photo used to find the door
H_MM = 2089     # outer height of the frame (ERKADO), the width comes from the photo
# Floor Decor's renders share one framing: the door with its frame at this box of the 1200x1200 photo.
STANDARD = [351, 33, 498, 1101]
# a white door on a white wall: only the leaf is found, not the frame
LEAF_ONLY = [378, 60, 450, 1074]
CACHE = os.environ.get('DOORS_CACHE')  # an earlier doors.json: its boxes are reused, no download

class Missing(Exception): pass

def get(url, tries=4):
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'door-visualizer-import'}), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404: raise Missing(url)  # the store links a photo it no longer has
            if k == tries - 1: raise
            time.sleep(2 * (k + 1))
        except Exception:
            if k == tries - 1: raise
            time.sleep(2 * (k + 1))

def products():
    out, page = [], 1
    while True:
        ps = json.loads(get(f'{SHOP}/products.json?limit=250&page={page}'))['products']
        if not ps: return out
        out += ps; page += 1

def interior(p):
    return p['product_type'] in TYPES and 'vhodna' not in p['handle'] and 'входна' not in p['title'].lower()

def file_of(src):
    return src.split('/files/')[-1].split('?')[0]

def box(fname, orig_w, orig_h):
    im = Image.open(io.BytesIO(get(f'{SHOP}/cdn/shop/files/{urllib.parse.quote(fname)}?width={PROBE_W}')))
    b = detect_img(im)
    if not b: return None
    x0, y0, x1, y1 = b
    if not (0.25 < x1 - x0 < 0.6 and 0.75 < y1 - y0 < 0.97): return None
    return [round(x0 * orig_w), round(y0 * orig_h), round((x1 - x0) * orig_w), round((y1 - y0) * orig_h)]

def main():
    handles = [p['handle'] for p in products() if interior(p)]
    print(len(handles), 'interior door products', flush=True)
    with cf.ThreadPoolExecutor(12) as ex:
        full = list(ex.map(lambda h: json.loads(get(f'{SHOP}/products/{urllib.parse.quote(h)}.json'))['product'], handles))
    jobs = []
    for p in full:
        imgs = {i['id']: i for i in p['images']}
        for v in p['variants']:
            im = imgs.get(v.get('image_id'))
            # 'ral-cvetove' is a colour fan for 'any RAL colour', not a door
            if im and v.get('available', True) and 'cvetove' not in im['src']: jobs.append((p, v, im))
    print(len(jobs), 'variants with a photo', flush=True)
    cached = {}
    if CACHE:
        for m in json.load(open(CACHE))['models']:
            for v in m['v']: cached[(v['id'], v['img'])] = v['crop']
    def run(j):
        p, v, im = j
        if (v['id'], file_of(im['src'])) in cached: return j, cached[(v['id'], file_of(im['src']))]
        try: return j, box(file_of(im['src']), im['width'], im['height'])
        except Missing: return j, 'missing'
        except Exception: return j, None
    models, skipped, missing = {}, 0, 0
    with cf.ThreadPoolExecutor(16) as ex:
        for n, (j, b) in enumerate(ex.map(run, jobs)):
            if n % 500 == 0: print(n, flush=True)
            p, v, im = j
            if b == 'missing': missing += 1; continue
            if not b: skipped += 1
            m = models.setdefault(p['handle'], {
                'h': p['handle'], 'name': re.sub(r'\s+', ' ', p['title']).strip(), 'tags': p.get('tags', []), 'v': []})
            m['v'].append({'id': v['id'], 'finish': v['title'], 'price': float(v['price']),
                           'img': file_of(im['src']), 'crop': b, 'size': (im['width'], im['height'])})
    fixed = 0
    for m in models.values():
        # within a model all colours are the same render: one box, the most common one found
        found = [tuple(v['crop']) for v in m['v'] if v['crop'] and list(v['crop']) != LEAF_ONLY]
        mode = list(max(set(found), key=found.count)) if found else None
        for v in m['v']:
            want = mode or (STANDARD if v['size'] == (1200, 1200) else None)
            if want and (not v['crop'] or max(abs(a - b) for a, b in zip(v['crop'], want)) > 15):
                v['crop'] = want; fixed += 1
        m['v'] = [v for v in m['v'] if v['crop']]
        for v in m['v']:
            b = v.pop('crop'); v.pop('size')
            v['crop'] = b; v['mm'] = [round(H_MM * b[2] / b[3]), H_MM]
    models = {k: m for k, m in models.items() if m['v']}
    print(fixed, 'boxes taken from the rest of the model', flush=True)
    doc = {'store': 'Floor Decor', 'shop': SHOP, 'updated': time.strftime('%Y-%m-%d'),
           'models': sorted(models.values(), key=lambda m: m['name'])}
    with open(OUT, 'w', encoding='utf-8') as f: json.dump(doc, f, ensure_ascii=False, separators=(',', ':'))
    with open(os.path.join(os.path.dirname(OUT), 'handles.json'), 'w', encoding='utf-8') as f:
        json.dump(sorted(m['h'] for m in doc['models']), f, ensure_ascii=False, separators=(',', ':'))  # for widget.js
    print(len(doc['models']), 'models,', sum(len(m['v']) for m in doc['models']), 'doors,', skipped, 'without a box found,', missing, 'photos missing on the store')

if __name__ == '__main__':
    main()
