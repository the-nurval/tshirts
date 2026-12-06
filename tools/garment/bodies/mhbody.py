"""Тело MakeHuman (CC0) из базового меша и макро-целей. Выход: npz verts (м, Z вверх, лицом к -Y), faces."""
import gzip, sys, numpy as np
from pathlib import Path
D = Path(sys.argv[1])  # .../mpfb/data
gender, weight, muscle = float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4])
out = sys.argv[5]
verts, faces, cur = [], [], None
jgroups = {}
for line in open(D/'3dobjs/base.obj'):
    if line.startswith('v '): verts.append([float(t) for t in line.split()[1:4]])
    elif line.startswith('g '): cur = line.split()[1]
    elif line.startswith('f ') and cur.startswith('joint-'):
        jgroups.setdefault(cur, set()).update(int(t.split('/')[0]) - 1 for t in line.split()[1:])
    elif line.startswith('f ') and cur == 'body':
        faces.append([int(t.split('/')[0]) - 1 for t in line.split()[1:]])
V = np.array(verts)
def target(p):
    p = D/'targets'/p
    if not p.exists(): print('нет', p); return
    for l in gzip.open(p, 'rt'):
        if l.startswith('#') or not l.strip(): continue
        i, x, y, z = l.split(); yield int(i), (float(x), float(y), float(z))
def apply(p, w):
    if w <= 1e-6: return
    for i, d in target(p): V[i] += w * np.array(d)
def two(v, lo, mid, hi):
    return {lo: max(0, 1 - v / .5), mid: 1 - abs(v - .5) / .5, hi: max(0, (v - .5) / .5)}
G = {'female': 1 - gender, 'male': gender}
MU = two(muscle, 'minmuscle', 'averagemuscle', 'maxmuscle')
WE = two(weight, 'minweight', 'averageweight', 'maxweight')
for g, wg in G.items():
    apply(f'macrodetails/caucasian-{g}-young.target.gz', wg)
    for mu, wm in MU.items():
        for we, ww in WE.items():
            apply(f'macrodetails/universal-{g}-young-{mu}-{we}.target.gz', wg * wm * ww)
            apply(f'macrodetails/proportions/{g}-young-{mu}-{we}-idealproportions.target.gz', wg * wm * ww)
used = np.unique(np.concatenate([np.array(f) for f in faces]))
remap = -np.ones(len(V), int); remap[used] = np.arange(len(used))
F = [[remap[i] for i in f] for f in faces]
P = V[used] * 0.1  # дм -> м
P = np.stack([P[:, 0], -P[:, 2], P[:, 1]], 1)  # Y вверх -> Z вверх, лицо (+Z MH) -> -Y
J = {}
for name in ['joint-l-shoulder','joint-r-shoulder','joint-l-elbow','joint-r-elbow','joint-l-hand','joint-r-hand','joint-neck','joint-l-clavicle','joint-r-clavicle']:
    c = V[sorted(jgroups[name])].mean(0) * 0.1
    J[name] = [c[0], -c[2], c[1]]
    print(name, np.round(J[name], 3))
np.savez(out, verts=P, faces=np.array(F, dtype=object), joints=np.array([J], dtype=object), allow_pickle=True)
print('verts', len(P), 'faces', len(F), 'bbox', P.min(0).round(3), P.max(0).round(3))
