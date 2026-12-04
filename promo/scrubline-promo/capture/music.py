# Scrubline promo track v2 ("scrubline-drive"): 120 BPM, 30 s, original synthesis, deterministic (fixed seed).
# Sections: 0-2.5 intro build, 2.5-4.5 pre-drop with snare roll, 4.5-22 full drop (fills before 8.5/12.5/15.5),
# 22-24 riser + roll, 24-27.5 second drop, 27.5-30 final hit and tail.
import numpy as np, wave, sys
SR=44100; BEAT=0.5; DUR=30.0; N=int(SR*DUR)
L=np.zeros(N); R=np.zeros(N); duck=np.ones(N)
rng=np.random.default_rng(11)
def add(sig,t,pan=0.0,g=1.0,bus=None):
    i=int(round(t*SR)); n=min(len(sig),N-i)
    if n<=0 or i<0: return
    (bus or (L,R))[0][i:i+n]+=sig[:n]*g*(1-max(pan,0)); (bus or (L,R))[1][i:i+n]+=sig[:n]*g*(1+min(pan,0))
def lp(x,a):
    y=np.empty_like(x); p=0.0; a=np.broadcast_to(np.asarray(a,float),x.shape)
    for i in range(len(x)): p+=a[i]*(x[i]-p); y[i]=p
    return y
def hp(x,a): return x-lp(x,a)
NOTE=lambda m:440*2**((m-69)/12)
tt=lambda n: np.arange(n)/SR
def kick(g=1):
    n=int(.42*SR); t=tt(n); f=48+190*np.exp(-t*42)
    body=np.sin(2*np.pi*np.cumsum(f)/SR)*np.exp(-t*7.5)
    click=rng.standard_normal(n)*np.exp(-t*400)*.5
    return np.tanh((body+click)*2.2)*g
def snare():
    n=int(.3*SR); t=tt(n); nz=hp(rng.standard_normal(n),.15)*np.exp(-t*16)
    tone=np.sin(2*np.pi*190*t)*np.exp(-t*28)
    return np.tanh((nz*.7+tone*.6)*1.6)*.55
def clap():
    n=int(.25*SR); t=tt(n); x=hp(rng.standard_normal(n),.2); e=sum(np.exp(-np.maximum(t-d,0)*40)*(t>=d) for d in (0,.01,.02))
    return x*e*.22
def hat(o=False):
    n=int((.22 if o else .045)*SR); x=hp(rng.standard_normal(n),.6); return x*np.exp(-tt(n)*(14 if o else 90))*.16
def saw(f,n,det=(0,)):
    t=tt(n); return sum(2*((f*(1+d)*t)%1)-1 for d in det)/len(det)
SUP=(-.018,-.011,-.005,0,.005,.011,.018)
prog=[(45,[57,60,64,69,72]),(41,[57,60,65,69,72]),(48,[55,60,64,67,72]),(43,[55,59,62,67,71])]  # Am F C G
drop=lambda t: (4.5<=t<22.0) or (24.0<=t<27.5)
build=lambda t: (2.5<=t<4.5) or (22.0<=t<24.0)
# ---- drums
nb=int(DUR/BEAT)
for b in range(nb):
    t=b*BEAT
    if t<27.5:
        if drop(t) or (t<2.5 and b%2==0) or build(t):
            add(kick(1 if drop(t) else .7),t)
            k=int(t*SR); n=min(int(.38*SR),N-k)
            if drop(t): duck[k:k+n]=np.minimum(duck[k:k+n],1-0.85*np.exp(-tt(n)*9))
        if drop(t) and b%2==1: add(snare(),t,g=1); add(clap(),t,g=1)
        if t>=1.5: add(hat(True),t+BEAT/2,pan=.25,g=.7 if drop(t) else .4)
        if drop(t) or build(t):
            for s in range(4): add(hat(),t+s*BEAT/4,pan=-.3,g=(.9 if s%2 else .5))
# snare rolls into the drops (8ths -> 16ths -> 32nds, rising)
for a,bb in ((2.5,4.5),(22.0,24.0)):
    t=a; k=0
    while t<bb-1e-6:
        frac=(t-a)/(bb-a); step=BEAT/2 if frac<.4 else (BEAT/4 if frac<.75 else BEAT/8)
        add(snare(),t,g=.35+.6*frac,pan=(-.2 if k%2 else .2)); t+=step; k+=1
# fills at section changes: a short snare flam
for t in (8.0,12.0,15.0):
    for s in range(4): add(snare(),t+s*BEAT/4,g=.5+.12*s)
# ---- bass: rolling 16ths reese, ducked
bass=np.zeros(N)
for b in range(nb):
    t=b*BEAT
    if not drop(t): continue
    root=prog[int(t//2)%4][0]
    for s in range(1,4):
        n=int(BEAT/4*SR*.92); x=saw(NOTE(root-12),n,(-.008,0,.008))
        x=x*np.minimum(tt(n)/.004,1)*np.exp(-tt(n)*6)
        i=int((t+s*BEAT/4)*SR); m=min(n,N-i); bass[i:i+m]+=x[:m]
bass=np.tanh(lp(bass,.06)*3)*.42
# ---- supersaw chords (sustained, pumping) and arp
pad=np.zeros(N)
for bar in range(int(DUR/2)):
    t0=bar*2.0
    if t0>=27.0: break
    root,ch=prog[bar%4]; n=int(2.0*SR)
    lvl=1.0 if drop(t0) or drop(t0+1) else (.3 if build(t0) or build(t0+1) or t0>=1.0 else .25)
    x=sum(saw(NOTE(m),n,SUP) for m in ch)/len(ch)
    i=int(t0*SR); m=min(n,N-i); pad[i:i+m]+=x[:m]*lvl
cut=np.concatenate([np.linspace(.02,.25,int(4.5*SR)), np.full(int(17.5*SR),.25), np.linspace(.06,.3,int(2*SR)), np.full(N-int(24*SR),.3)])[:N]
pad=lp(pad,cut)*.55
arp=np.zeros(N)
for b in range(nb*4):
    t=b*BEAT/4
    if t>=27.5 or t<1.0: continue
    ch=prog[int(t//2)%4][1]; m=ch[(b*3)%len(ch)]+12; n=int(BEAT/4*SR*.85)
    x=saw(NOTE(m),n,(-.004,.004))*np.exp(-tt(n)*22)*(1.0 if drop(t) else .55)
    i=int(t*SR); k=min(n,N-i); arp[i:i+k]+=x[:k]
arp=lp(arp,.25)*.16
for x,pn in ((bass*duck,0),(pad*duck,0),(arp*(0.6+0.4*duck),0)):
    L+=x; R+=x
# stereo width on the pad
d=int(.012*SR); R[d:]+=pad[:-d]*duck[d:]*.25; L+=pad*duck*.05
# ---- risers and impacts
for a,bb in ((0.6,2.5),(2.6,4.5),(20.5,24.0)):
    n=int((bb-a)*SR); t=tt(n); u=t/(bb-a)
    x=lp(rng.standard_normal(n),.01+.6*u**2)*u**2*.6; add(x,a,pan=.1); add(x,a+0.003,pan=-.1)
    f=150+2500*u**2; add(np.sin(2*np.pi*np.cumsum(f)/SR)*u**3*.12,a)
for t in (2.5,4.5,8.5,12.5,15.5,24.0,27.5):
    n=int(1.6*SR); u=tt(n); big=t in (4.5,24.0,27.5)
    boom=np.sin(2*np.pi*np.cumsum(38+80*np.exp(-u*6))/SR)*np.exp(-u*(2.2 if big else 4))
    crash=hp(rng.standard_normal(n),.5)*np.exp(-u*(1.6 if big else 3))*.35
    add(np.tanh(boom*1.5)*(1.0 if big else .6)+crash,t)
# final chord
n=int(3*SR); x=sum(saw(NOTE(m),n,SUP) for m in [45,57,64,69,72,76])/6
add(lp(x,.08)*np.exp(-tt(n)*.9)*.6,27.5)
# ---- master: soft clip, normalise, fade
mix=np.stack([L,R],1); mix=np.tanh(mix*1.6/np.max(np.abs(mix))*1.4); mix/=np.max(np.abs(mix))/.95
f=int(.8*SR); mix[-f:]*=np.linspace(1,0,f)[:,None]
with wave.open(sys.argv[1],'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((mix*32767).astype('<i2').tobytes())
