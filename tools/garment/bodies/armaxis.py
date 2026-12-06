import sys, numpy as np
from bodylib import *
V,F=load(sys.argv[1]); E=edges_of(F); neck=float(sys.argv[2]); gap=float(sys.argv[3])
cs=[]
for z in np.arange(neck-0.20, neck-0.42, -0.015):
    P=section(V,E,z); P=P[P[:,0]>0]
    T=torso(np.vstack([P, -P*[1,-1]*0+P*[-1,1]]),gap)  # torso cluster (symmetrized)
    tx=T[:,0].max()
    A=P[P[:,0]>tx+0.01]
    if len(A)>5: cs.append((A[:,0].mean(), z))
cs=np.array(cs); print(cs.round(3))
# fit x = a + b z
b,a=np.polyfit(cs[:,1],cs[:,0],1)
import math
print('угол руки от вертикали', round(math.degrees(math.atan(-b)),1))
zj=neck-0.104; print('сустав (оценка) x', round(a+b*zj,3),'z',round(zj,3))
