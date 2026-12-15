# Finds the door (with its frame) in a Floor Decor product render: grey wall, door in the middle, floor below.
import sys, numpy as np
from PIL import Image
def peaks(p, thr):
    return [i for i in range(1, len(p)-1) if p[i] >= thr and p[i] >= p[i-1] and p[i] >= p[i+1]]
def detect(path):
    return detect_img(Image.open(path))
def detect_img(im):
    im = im.convert('L'); W, H = im.size
    L = np.asarray(im).astype(np.float32)
    gx = np.abs(np.diff(L, axis=1))  # H x W-1
    colp = (gx[int(H*.2):int(H*.8)] > 12).mean(0)
    xs = peaks(colp, 0.6)
    xs = [x for x in xs if W*.05 < x < W*.95]
    if len(xs) < 2: return None
    x0, x1 = min(xs) + 1, max(xs) + 1
    gy = np.abs(np.diff(L, axis=0))  # H-1 x W
    m = int((x1-x0)*.08)
    rowp = (gy[:, x0+m:x1-m] > 12).mean(1)
    ys = peaks(rowp, 0.6)
    top = [y for y in ys if y < H*.4]
    if not top: return None
    y0 = min(top) + 1
    yb = [y for y in ys if y > H*.8]
    y1 = max(yb) + 1 if yb else H
    return [x0/W, y0/H, x1/W, y1/H]
if __name__ == '__main__':
    for p in sys.argv[1:]: print(p.split('/')[-1][-40:], [round(float(v), 4) for v in detect(p)])
