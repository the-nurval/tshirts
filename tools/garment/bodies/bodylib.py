import numpy as np
def load(p):
    d=np.load(p,allow_pickle=True); return d['verts'].astype(float), [list(f) for f in d['faces']]
def edges_of(F):
    E=set()
    for f in F:
        for i in range(len(f)):
            a,b=f[i],f[(i+1)%len(f)]; E.add((min(a,b),max(a,b)))
    return np.array(sorted(E))
def hull(P):
    P=sorted(map(tuple,P))
    def cr(o,a,b): return (a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0])
    lo=[];up=[]
    for p in P:
        while len(lo)>=2 and cr(lo[-2],lo[-1],p)<=0: lo.pop()
        lo.append(p)
    for p in reversed(P):
        while len(up)>=2 and cr(up[-2],up[-1],p)<=0: up.pop()
        up.append(p)
    return np.array(lo[:-1]+up[:-1])
def perim(h): return float(np.linalg.norm(np.diff(np.vstack([h,h[:1]]),axis=0),axis=1).sum())
def section(V,E,z):
    a,b=V[E[:,0]],V[E[:,1]]
    m=(a[:,2]-z)*(b[:,2]-z)<0
    a,b=a[m],b[m]; t=(z-a[:,2])/(b[:,2]-a[:,2])
    return (a+(b-a)*t[:,None])[:,:2]
def torso(P, gap=0.015):
    """центральный кластер (содержит x=0) по связности точек сечения"""
    if len(P)==0: return P
    # кластеризация: соседство < gap
    n=len(P); lab=-np.ones(n,int); c=0
    for i in range(n):
        if lab[i]>=0: continue
        st=[i]; lab[i]=c
        while st:
            j=st.pop(); d=np.linalg.norm(P-P[j],axis=1); nb=np.where((d<gap)&(lab<0))[0]; lab[nb]=c; st.extend(nb.tolist())
        c+=1
    best=min(range(c),key=lambda k: abs(P[lab==k][:,0].mean()) + (0 if (P[lab==k][:,0].min()<0<P[lab==k][:,0].max()) else 10))
    return P[lab==best]
