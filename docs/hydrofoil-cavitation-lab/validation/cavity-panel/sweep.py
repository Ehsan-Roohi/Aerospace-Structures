"""Branches of steady cavities on one section at one incidence, as functions of the cavity length.

usage: sweep.py <section> <alpha deg> <partial|one|two> <lengths, comma separated> [H=<height/chord>] [end=round] [zone=1] [lam=.15] [amp=.6] [m=1] [tag=...] [start=x_u[,x_l]] [pivot=.25] [save=<folder for the solutions>]
section: a NACA code (4412), -4412 for its mirror image, or mit / mit:<nose radius> for the plano-convex section
partial  upper-side cavity closed on the section (length = reattachment point x/c)
one      cavity from the upper side that closes behind the section, lower side wetted (length = contour end)
two      both sides detached
end=round takes the rounded cavity end of version 0.4.0, and zone=2 makes its closure zone twice as long as the cavity asks for; without it the speed falls linearly over the last part of the cavity (lam, amp).
A lower-side cavity is the upper-side cavity of the mirror image at -alpha.
Every converged point is written with its margins; 'ok' marks the points that pass the strict checks."""
import json, sys, time
import numpy as np
import cavpanel as cp
ERR = (RuntimeError, np.linalg.LinAlgError)
name, adeg, kind, Ls = sys.argv[1], float(sys.argv[2]), sys.argv[3], [float(v) for v in sys.argv[4].split(',')]
opt = dict(v.split('=') for v in sys.argv[5:]); H, lam, amp, m = (float(opt.get(k, d)) for k, d in (('H', 0), ('lam', .15), ('amp', .6), ('m', 1)))
al, t0 = np.radians(adeg), time.time()
END = {'closure': 'round'} if opt.get('end') == 'round' else {}
ZONE = float(opt.get('zone', 1))                               # factor on the length of the closure zone, to test how much depends on it


tc = float(opt.get('t', .06))


def section(code):
    if code.startswith('mit'):
        return cp.plano_convex(tc, float(code.split(':')[1]) if ':' in code else 0.0)
    s = -1 if code[0] == '-' else 1; c = code.lstrip('-')
    return cp.naca4(int(c[2:]) / 100, camber=s * int(c[0]) / 100, position=int(c[1]) / 10 or .4)


w = section(name); T = cp.Tunnel(H, al, (float(opt.get('pivot', .25)), 0.)) if H else None
hn = (lambda h: min(h, h / .01578 * w.nose)) if w.nose else (lambda h: h)
fixed = name == 'mit' or 'fixed' in opt                       # sharp leading edge: the cavity starts at the edge


def wetted(tunnel=T):
    s = cp.spaced(w.smax, w.smin, [(w.smax, .004), (0., hn(.0015)), (w.smin, .004)], .02, .1, 4); X = w.pos(s); X[-1] = X[0]
    g, _ = cp.solve_wetted(X, al, tunnel); c = 1 - g ** 2; u = s > w.sTip; i = int(np.argmin(np.where(u, c, 9))); j = int(np.argmin(np.where(u, 9, c)))
    return dict(CL=cp.section_forces(X, c, al)['CL'], cpmin_upper=float(c[i]), s_upper=float(s[i]), x_upper=float(X[i, 0]), cpmin_lower=float(c[j]), x_lower=float(X[j, 0]))


def ok(r):
    return bool(min(r['min_margin_upper'], r['min_margin_lower']) >= -1e-13 and min(r.get('min_gap_upper', 0), r.get('min_gap_lower', 0), r.get('min_h', 0)) >= -1e-13)


wet = wetted(); rows = []; g = None; print('%s alpha %g H %g wetted CL %.4f  cpmin %.3f at %.4f (upper) %.3f at %.4f (lower)' % (name, adeg, H, wet['CL'], wet['cpmin_upper'], wet['x_upper'], wet['cpmin_lower'], wet['x_lower']), flush=True)
st = [float(v) for v in opt['start'].split(',')] if 'start' in opt else []
su = w.s_upper(st[0]) if st else w.sTip + {'partial': 1.1, 'one': 1.24, 'two': 1.68}[kind] * (wet['s_upper'] - w.sTip); sl = w.s_lower(st[1] if len(st) > 1 else .135)


def point(l):
    global g, su, sl
    if kind == 'partial' and g is None and name.startswith('mit:'):
        q = cp.partial_cavity(cp.plano_convex(tc), al, 0., w.s_upper(l), m=m, lam=lam, tunnel=T, hD=.0003, hN=.0015, sigma0=1 + .2 * adeg); g, su = cp.partial_guess(q), 0.
    if kind == 'partial':
        o = dict(m=m, lam=lam, tunnel=T, sigma0=1. if g is not None else 1 + .2 * adeg if fixed else max(.5, -.7 * wet['cpmin_upper']), hD=.0003, hN=hn(.0015), hrel=.021 if w.nose else None, hE=min(.004, .015 * l), hc=min(.015, .08 * l), **END)
        p = sharp(l, o) if fixed else cp.solve_partial(w, al, w.s_upper(l), su, guess=g, **o)
        g, su = cp.partial_guess(p), p.sD
        if ZONE != 1 and p.zone:
            o['zone'] = ZONE * p.zone; p = sharp(l, o) if fixed else cp.solve_partial(w, al, w.s_upper(l), su, guess=g, **o)
    else:
        if kind == 'two' and g is None: first_two(l)
        o = dict(m=m, lam=lam, amp=amp, tunnel=T, hN=hn(.003), hrel=.03, hc=.06 * max(1, l / 8), **END); s0 = dict(sigma0=.3 / max(l - .5, .3)) if g is None else {}
        p = cp.solve_supercavity(w, al, su, sl if kind == 'two' else None, length=l, two_sided=kind == 'two', guess=g, **o, **s0)
        g, su, sl = cp.super_guess(p), p.sDu, (p.sDl if kind == 'two' else sl)
        if ZONE != 1: p = cp.solve_supercavity(w, al, su, sl if kind == 'two' else None, length=l, two_sided=kind == 'two', guess=g, **{**o, 'zone': ZONE * p.zone})
    fr = p.fore if kind == 'partial' else p.sw; gf = p.gam[p.iD:] if kind == 'partial' else p.gam[p.iDu:p.iDl + 1]; k = np.where(gf[:-1] * gf[1:] <= 0)[0]
    r = cp.report(p); r.update(s_stagnation=[float(fr[i]) for i in k], sTip=w.sTip, l=l, ok=ok(r), sD_upper=float(p.sD if kind == 'partial' else p.sDu), CM=moment(p))
    if 'save' in opt: np.savez_compressed('%s/%s_a%g_%s_l%g.npz' % (opt['save'], name.replace(':', '_'), adeg, kind, l), X=p.X, gam=p.gam, qc=p.qc, alpha=al, xT=getattr(p, 'xT', 0.), **{k: getattr(p, k) for k in ('iDu', 'iDl', 'iE', 'iD') if hasattr(p, k)}, **(dict(sT=p.sT, cav=p.cav) if kind == 'partial' else {}))
    return r


def sharp(l, o):
    """Cavity from a sharp edge.  Next to the edge the discrete equations have more than one solution; the one
    without pressures below the cavity pressure is wanted, so other starts are tried until the checks pass."""
    last = None
    for l0, s0 in [(None, 0)] * (g is not None) + [(a, b) for a in (l, .1, .2, .35, .5) for b in (o['sigma0'] if g is None else 1 + .2 * adeg, .5, 2., 4.)]:
        try:
            q = dict(o); h = g
            if l0 is not None:
                a = cp.partial_cavity(w, al, 0., w.s_upper(l0), **{**q, 'sigma0': s0, 'hE': min(.004, .015 * l0), 'hc': min(.015, .08 * l0)}); h = cp.partial_guess(a)
            p = cp.partial_cavity(w, al, 0., w.s_upper(l), guess=h, **q); last = p
            if ok(cp.report(p)): return p
        except ERR: pass
    if last is None: raise RuntimeError('no start at the sharp edge')
    return last


def lower_start(p, part):
    """Starting shape for a cavity on both sides, from a one-sided one: the lower cavity leaves the wall at
    part * (point of lowest pressure on the lower side), follows the wall to the rear end and continues along
    the lower surface of the one-sided cavity."""
    r = cp.report(p); x = part * r['min_margin_x_lower']; s = w.s_lower(x); d = cp.super_guess(p); (xD, yD), L = w.pos(s), p.length
    lx, ly = p.X[p.iDl:, 0], p.X[p.iDl:, 1]; xs = np.r_[np.linspace(xD, 1, 200), lx[lx > 1]]; d['tl'] = (xs - xD) / (L - xD)
    d['dl'] = np.where(xs <= 1, w.y_lower(np.minimum(xs, 1)), np.interp(xs, lx, ly)) - (yD + (d['yE'] - yD) * d['tl'])
    return s, d


def first_two(l):
    """First two-sided cavity: from the one-sided cavity of the same length."""
    global g, su, sl
    o = dict(m=m, lam=lam, amp=amp, tunnel=T, hN=hn(.003), hrel=.03, hc=.06 * max(1, l / 8), **END); s1 = w.sTip + 1.24 * (wet['s_upper'] - w.sTip)
    one = lambda **c: cp.solve_supercavity(w, al, w.s_upper(st[0]) if st else s1, None, length=l, sigma0=.3 / max(l - .5, .3), **{**o, **c})
    try: q = one()
    except ERR:
        if not END: raise
        q = one(closure='linear')                             # only a start; at this length it may be too thin for a rounded end
    a = cp.report(q)
    print('one-sided start: l %.3f sigma %.5f xDu %.4f lower margin %+.3f at %.4f' % (l, a['sigma'], a['xD_upper'], a['min_margin_lower'], a['min_margin_x_lower']), flush=True)
    for part in (.6, 1., .8, .4):
        try:
            s, d = lower_start(q, part); p = cp.solve_supercavity(w, al, q.sDu, s, length=l, two_sided=True, guess=d, **o); r = cp.report(p)
            print('   start at %.4f -> xDu %.5f xDl %.5f sigma %.5f margins %+.1e %+.1e' % (w.pos(s)[0], r['xD_upper'], r['xD_lower'], r['sigma'], r['min_margin_upper'], r['min_margin_lower']), flush=True)
            if r['min_margin_lower'] > -1e-3: g, su, sl = cp.super_guess(p), p.sDu, p.sDl; return
        except ERR as e: print('   part %g failed: %s' % (part, repr(e)[:90]), flush=True)
    raise RuntimeError('no two-sided start')


def moment(p):
    """Moment about the quarter chord, positive nose-up, from the pressure on the section's own surface."""
    M = 0.
    for X, f in cp.loaded_surface(p):
        d = np.diff(X, axis=0); q = .5 * (f[1:] + f[:-1]); c = .5 * (X[1:] + X[:-1]) - [.25, 0.]; M -= float(np.sum(c[:, 0] * q * d[:, 0] + c[:, 1] * q * d[:, 1]))
    return M


for l in Ls:
    try:
        r = point(l); rows.append(r)
        print('%-7s l %.3f end %.4f sigma %.5f xDu %.5f xDl %.4f CL %+.4f CD %.4f CM %+.4f mU %+.1e@%.3f mL %+.1e@%.3f gap %+.0e %+.0e vn %.0e A %.2f n %d it %d t %.0f %s' % (kind, l, r['length'], r['sigma'], r['xD_upper'], r.get('xD_lower', 0), r['CL'], r['CD'], r['CM'], r['min_margin_upper'], r['min_margin_x_upper'],
              r['min_margin_lower'], r['min_margin_x_lower'], r.get('min_gap_upper', r.get('min_h', 0)), r.get('min_gap_lower', 0), r['rms_vn_mid'], r['A'], r['nodes'], r['iterations'], time.time() - t0, 'ok' if r['ok'] else 'REJECTED'), flush=True)
    except ERR as e:
        print(kind, 'l', l, 'FAILED', repr(e)[:150], flush=True)
law = 'round' if END else 'lam%g_A%g' % (lam, amp)
json.dump(dict(section=name, alpha=adeg, kind=kind, H=H, **(dict(end='round') if END else dict(lam=lam, amp=amp)), m=m, wetted=wet, rows=rows), open('results/sweep_%s_a%g_%s_H%g_%s_m%g%s.json' % (name.replace(':', '_'), adeg, kind, H, law, m, opt.get('tag', '')), 'w'), indent=1)
