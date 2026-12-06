"""Нормализует тело: основание шеи в (0, 0, 0), обрезка ниже бёдер. Пишет сустав плеча и исходный угол руки."""
import sys, numpy as np
from bodylib import *
src, out, neck_z, jx, jz, ang = sys.argv[1], sys.argv[2], *map(float, sys.argv[3:7])
V,F=load(src); E=edges_of(F)
P=torso(section(V,E,neck_z-0.22), 0.045)
ny=(P[:,1].min()+P[:,1].max())/2
V=V-np.array([0,ny,neck_z])
keep=[f for f in F if V[f,2].max()>-0.95]
used=np.unique(np.concatenate([np.array(f) for f in keep])); rm=-np.ones(len(V),int); rm[used]=np.arange(len(used))
V=V[used]; F=[[int(rm[i]) for i in f] for f in keep]
np.savez(out, verts=V, faces=np.array(F,dtype=object), joint=np.array([jx, jz-neck_z]), arm_angle=ang)
print(out, len(V), 'шея y', round(ny,3), 'сустав', jx, round(jz-neck_z,3), 'угол', ang)
