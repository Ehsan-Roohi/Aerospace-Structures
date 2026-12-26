"""Circular-arc section of Parkin (Caltech, 1956): sharp leading edge, wedge and flat back, blunt base.

The method is that of cavpanel.py (same kernel, Newton solver, closure and acceptance checks).  New here are only the
section and the places where the cavities leave it, all of them sharp edges:

A  leading edge (back) and lower rear corner: only the arc face is wetted
B  knee of the back and lower rear corner: wedge and face are wetted
E  leading edge (face) and knee: only the wedge is wetted
C  B plus a short cavity from the leading edge that closes on the wedge
D  B plus a short cavity from the leading edge that closes on the face
E and D are computed as upper-side cavities of the mirrored section at -alpha.

usage: parkin.py <A|B|E|C|D> <alpha deg> <lengths, comma separated> [H=5.889] [pivot=.5,.08] [lam=.15] [amp=.6] [m=1] [bub=.05] [tag=] [save=<folder>]
       [to=<alpha>] march in incidence at the first length  [keep=<folder>] store the states  [state=<file>] start from a stored state (C and D)
       [sec=wedge] the other section of the report, called flat plate or wedge: patterns A, B and C, incidence from its lower face
       [sec=symwedge] the same section with its centre line along the stream (alpha 0 here, 5 degrees in the report), pattern B, pivot=.5,0
Lengths are ends of the computational contour in chords; the cavitation number is a result."""
import json, os, sys, time
import numpy as np
import cavpanel as cp

ERR = (RuntimeError, np.linalg.LinAlgError)
CHORD, RADIUS, KNEE, BASE = 60.452, 217.17, 60.452 - 30.937, 10.160          # mm, from the drawing of the section
R, KX, KY = RADIUS / CHORD, KNEE / CHORD, BASE / CHORD


SEC = 'arc'


def use(name):
    """'wedge': two flat faces, 5 degrees to either side of the centre line of length 1.740 in, the reference length.  The lower
    face lies on the x-axis.  The 'knee', where pattern B leaves the back, is the upper rear corner."""
    global SEC, KX, KY
    SEC = name
    if name == 'wedge': KX, KY = np.cos(np.radians(10)) / np.cos(np.radians(5)), np.sin(np.radians(10)) / np.cos(np.radians(5))
    if name == 'symwedge': KX, KY = 1., np.tan(np.radians(5))


def face(x):
    return np.sqrt(R * R - (x - .5) ** 2) - np.sqrt(R * R - .25)


def section(mirror=False, n=1200):
    """Back (wedge, then parallel to the chord) and face (arc); the blunt base is left open."""
    c = .5 * (1 - np.cos(np.pi * np.linspace(0, 1, n + 1)))
    if SEC == 'symwedge':
        w = cp.Wall(c, KY * c, c, -KY * c, 'wedge along the stream', cuts=(n,)); w.sTip, w.knee = 0., float(np.hypot(KX, KY))
        return w
    if SEC == 'wedge':
        L = float(np.hypot(KX, KY)); up, low = (KX * c, KY * c), (L * c, 0 * c)
        w = cp.Wall(low[0], low[1], up[0], -up[1], 'mirrored wedge', cuts=(n,)) if mirror else cp.Wall(*up, *low, 'wedge', cuts=(n,))
        w.sTip, w.knee = 0., -L if mirror else L
        return w
    xb, yb = np.r_[KX * c, KX + (1 - KX) * c[1:]], np.r_[KY * c, np.full(n, KY)]
    xf, yf = c, face(c)
    yf[0] = yf[-1] = 0.
    if mirror:
        w = cp.Wall(xf, -yf, xb, -yb, 'mirrored circular arc section', cuts=(n, 2 * n))
    else:
        w = cp.Wall(xb, yb, xf, yf, 'circular arc section', cuts=(n, 2 * n))
    w.sTip, w.knee = 0., float(np.hypot(KX, KY)) * (-1 if mirror else 1)
    return w


class TwoCavities(cp.CavityProblem):
    """Second cavity on the section with its own speed qb and recovery b: gamma = -qb + b*f on its nodes."""

    def second(self, nodes, f, qb, b):
        self.lb, self.fb, self.qb, self.b = np.asarray(nodes, int), np.asarray(f, float), float(qb), float(b)

    def _law(self):
        super()._law()
        self.gam[self.lb] = -self.qb + self.b * self.fb

    def init_gamma(self):
        self._law()
        C, n = cp.influence(self.X, tunnel=self.tunnel), len(self.X) - 1
        k = np.r_[self.li, self.lb]
        z = np.linalg.lstsq(np.c_[C[:n][:, self.wet], -np.ones(n)], -(self._psi_inf()[:n] + C[:n][:, k] @ self.gam[k]), rcond=None)[0]
        self.gam[self.wet], self.psi0 = z[:-1], z[-1]

    def jacobian(self):
        J, C = super().jacobian(), cp.influence(self.X, tunnel=self.tunnel)[:len(self.X) - 1][:, self.lb]
        return np.c_[J, -C.sum(1), C @ self.fb]

    def step(self, dz, f):
        super().step(dz, f)
        self.qb += f * dz[-2]
        self.b += f * dz[-1]

    def state(self):
        return super().state() + (self.qb, self.b)

    def restore(self, st):
        super().restore(st)
        self.qb, self.b = st[5], st[6]


def two_cavities(wall, alpha, sDu, sDl, length, sE, m=1., lam=.15, amp=.6, guess=None, bubble=None, tunnel=None,
                 hD=.0006, hw=.03, hc=.06, hE=.006, growth=.12, base=None, verbose=False, **kw):
    """Cavity behind the section (from sDu and sDl) and a cavity from the leading edge to sE on the upper side.
    base: solution of cp.supercavity with the same detachments, the starting shape of the rear cavity."""
    pu, pl = wall.pos(sDu), wall.pos(sDl)
    hb, he = min(.0004, .01 * sE), min(.004, .03 * sE)
    s1 = cp.spaced(sDu, sE, [(sDu, hD), (sE, he)], hw, growth, m)
    s2 = cp.spaced(sE, 0., [(sE, he), (0., hb), (lam * 0 + sE * (1 - lam), 2 * he)], min(.02, .08 * sE), growth, m)
    s3 = cp.spaced(0., sDl, [(0., hb), (sDl, hD)], hw, growth, m)
    Lu, Ll = length - pu[0], length - pl[0]
    xT = length - lam * max(Lu, Ll)
    xc = max(xT, 1 + .1 * (length - 1))
    aft = cp.spaced(length, xc, [(length, hE), (xT, 4 * hE)], hc, growth, m)
    xu = np.r_[aft, cp.spaced(xc, pu[0], [(pu[0], hD), (length, hE), (xT, 4 * hE)], hc, growth, m)[1:]]
    xl = np.r_[cp.spaced(pl[0], xc, [(pl[0], hD), (length, hE), (xT, 4 * hE)], hc, growth, m)[:-1], aft[::-1]]
    f = lambda x: np.maximum(x - xT, 0) / (length - xT)
    g = guess
    tu, tl = (xu - pu[0]) / Lu, (xl - pl[0]) / Ll
    yu = np.interp(tu, g['tu'], g['du']) + pu[1] + (g['yE'] - pu[1]) * tu
    yl = np.interp(tl, g['tl'], g['dl']) + pl[1] + (g['yE'] - pl[1]) * tl
    nrm, t = wall.normal(s2[1:-1]), s2[1:-1] / sE
    h = np.interp(t, bubble['t'], bubble['h']) * sE / bubble['sE']
    U, B = np.c_[xu, yu], np.c_[xl, yl]
    U[0] = B[-1] = (length, g['yE'])
    U[-1], B[0] = pu, pl
    X = np.vstack([U, wall.pos(s1[1:]), wall.pos(s2[1:-1]) + h[:, None] * nrm, wall.pos(s3[:-1]), B])
    iDu = len(U) - 1
    iE = iDu + len(s1) - 1
    iD = iE + len(s2) - 1
    iDl = iD + len(s3) - 1
    n = len(X) - 1
    law = {i: (-1. + amp * float(f(X[i, 0])), 0.) for i in range(iDu + 1)}
    law.update({i: (1. - amp * float(f(X[i, 0])), 0.) for i in range(iDl, n + 1)})
    move = [((i,), (0., 1.)) for i in range(1, iDu)] + [((i,), tuple(d)) for i, d in zip(range(iE + 1, iD), nrm)]
    move += [((i,), (0., 1.)) for i in range(iDl + 1, n)] + [((0, n), (0., 1.))]
    p = TwoCavities(X, alpha, np.r_[iDu + 1:iE, iD + 1:iDl], law, move, False, False, A=0., qc=g['qc'], tunnel=tunnel)
    sT = sE * (1 - lam)
    p.second(np.arange(iE, iD + 1), np.maximum(s2 - sT, 0) / (sE - sT), bubble['qb'], bubble['b'])
    p.init_gamma()
    p.solve(verbose=verbose, **kw)
    p.kind, p.iDu, p.iDl, p.iE, p.iD, p.wall, p.s2, p.sE = 'super', iDu, iDl, iE, iD, wall, s2, sE
    cp.settle_tail(p, **kw)
    p.length, p.lam, p.nu, p.sDu, p.sDl, p.xT = length, lam, 1., sDu, sDl, xT
    p.A = amp
    p.h = np.r_[0., np.sum((p.X[iE + 1:iD] - wall.pos(s2[1:-1])) * nrm, axis=1), 0.]
    return p


def bubble_guess(p):
    return dict(t=(p.s2 / p.sE)[::-1], h=p.h[::-1], sE=p.sE, qb=p.qb, b=p.b)


def summary(p):
    """Loads of the section, margins and field checks.  cp + sigma is integrated over the section's own surface from one
    detachment of the rear cavity to the other.  It is zero under a cavity, except in the zone where a leading-edge cavity
    closes: there the pressure of the cavity surface at the same station acts on the section, as in cavpanel.surface_loads.
    CL_wetted and CD_wetted leave the zone out."""
    X, g, w, n = p.X, p.gam, p.wall, len(p.X) - 1
    f, r = p.qc ** 2 - g ** 2, dict(sigma=float(p.qc ** 2 - 1), nodes=n, residual=float(p.history[-1]), iterations=len(p.history) - 1)
    parts = [np.arange(p.iDu, p.iDl + 1)] if not hasattr(p, 'iE') else [np.arange(p.iDu, p.iE + 1), np.arange(p.iD, p.iDl + 1)]
    ca, sa, Y = np.cos(p.alpha), np.sin(p.alpha), X.copy()
    if hasattr(p, 'iE'): Y[p.iE:p.iD + 1] = w.pos(p.s2)
    for tag, pieces in (('', [np.arange(p.iDu, p.iDl + 1)]), ('_wetted', parts)):
        F, M = np.zeros(2), 0.
        for k in pieces:
            d, q, c = np.diff(Y[k], axis=0), .5 * (f[k][1:] + f[k][:-1]), .5 * (Y[k][1:] + Y[k][:-1])
            F += [-np.sum(q * d[:, 1]), np.sum(q * d[:, 0])]
            M += np.sum(c[:, 0] * q * d[:, 0] + c[:, 1] * q * d[:, 1])            # nose-down about the leading edge
        r.update({'CL' + tag: float(F[1] * ca - F[0] * sa), 'CD' + tag: float(F[0] * ca + F[1] * sa), 'CMLE' + tag: float(-M)})
    k = np.concatenate([a[1:-1] for a in parts]); j = int(np.argmin(f[k]))
    r['min_wet_margin'], r['min_wet_margin_at'] = float(f[k][j]), [float(v) for v in X[k[j]]]
    a, b = g[p.iDu:p.iDl + 1], X[p.iDu:p.iDl + 1]
    z = np.flatnonzero(a[:-1] * a[1:] <= 0)
    r['stagnation'] = [[float(v) for v in b[i] - a[i] * (b[i + 1] - b[i]) / (a[i + 1] - a[i])] for i in z]
    if hasattr(p, 'iE'):
        r.update(bubble_end=float(p.sE), bubble_min_h=float(np.min(p.h[1:-1])), bubble_max_h=float(np.max(p.h)), bubble_A=float(p.b / p.qb), dq=float(p.qb - p.qc))
    r['length'], _, r['max_cavity_thickness'] = cp.cavity_end(X, p.iDu, p.iDl)
    U, B = X[1:p.iDu], X[p.iDl + 1:-1]                       # gap between the rear cavity and the section
    u, v = U[U[:, 0] < 1], B[B[:, 0] < 1]
    r['min_gap_upper'] = float(np.min(u[:, 1] - w.y_side(u[:, 0], 1))) if len(u) else 0.
    r['min_gap_lower'] = float(np.min(w.y_side(v[:, 0], -1) - v[:, 1])) if len(v) else 0.
    if len(u): r['min_gap_upper_x'] = float(u[int(np.argmin(u[:, 1] - w.y_side(u[:, 0], 1))), 0])
    if len(v): r['min_gap_lower_x'] = float(v[int(np.argmin(w.y_side(v[:, 0], -1) - v[:, 1])), 0])
    if p.sDu == 0. and w.knee > 0: r['gap_knee'] = float(np.interp(KX, U[::-1, 0], U[::-1, 1]) - KY)      # pattern A over the knee, between two nodes
    r['edge_cell'] = float(getattr(p, 'edge_cell', np.hypot(*(X[p.iDu + 1] - X[p.iDu]))))
    r['gap_rear_upper'] = float(np.interp(1., U[::-1, 0], U[::-1, 1]) - w.pos(w.smax)[1]) if p.sDu < w.smax - 1e-9 else 0.
    r['gap_rear_lower'] = float(w.pos(w.smin)[1] - np.interp(1., B[:, 0], B[:, 1])) if p.sDl > w.smin + 1e-9 else 0.
    d = np.diff(X, axis=0); ds = np.hypot(d[:, 0], d[:, 1])
    no = np.stack([d[:, 1], -d[:, 0]], axis=1) / ds[:, None]
    vn = np.sum(cp.velocity(.5 * (X[1:] + X[:-1]) + 1e-7 * ds[:, None] * no, X, g, p.alpha, p.tunnel) * no, axis=1)
    r['rms_vn_mid'], r['max_vn_mid'] = float(np.sqrt(np.sum(vn ** 2 * ds) / np.sum(ds))), float(np.max(np.abs(vn)))
    r['ok'] = bool(r['min_wet_margin'] >= -1e-13 and r['rms_vn_mid'] <= 3e-3 and min(r.get(k, 0.) for k in ('min_gap_upper', 'min_gap_lower', 'gap_knee', 'gap_rear_upper', 'gap_rear_lower')) >= -1e-13 and r.get('bubble_min_h', 0.) >= -1e-13)
    return r


def start(wall, al, su, sl, l, o):
    """First solution of a cavity behind the section, from the standard starting shape."""
    last = None
    for l0 in (2.5, 1.8, 3.5, 1.4):
        for s0 in (.5, .3, .8, .2):
            try:
                p = cp.supercavity(wall, al, su, sl, l0, sigma0=s0, **{**o, 'm': min(o['m'], 1.)})
                if abs(p.qc) < 3 and p.qc > 1: return walk(wall, al, su, sl, p, l, o)
            except ERR as e: last = e
    raise RuntimeError('cold start failed: %r' % last)


def longer(p, l, tunnel):
    """Starting shape for the contour end l: between walls a piece along the stream is put in (or taken out) behind the
    section, in a free stream the shape is stretched; both follow the direction of the stream."""
    g, a, t = cp.super_guess(p), p.length, np.tan(p.alpha)
    if tunnel is None or min(a, l) < 3:
        g['yE'] += (l - a) * t
        return g
    X, n, (pu, pl) = p.X, len(p.X) - 1, (p.X[p.iDu], p.X[p.iDl])
    x0 = 1 + .45 * (min(a, l) - 1)
    out = dict(yE=g['yE'] + (l - a) * t, qc=p.qc)
    for name, P, q in (('u', X[:p.iDu + 1][::-1], pu), ('l', X[p.iDl:], pl)):
        x = np.linspace(q[0], l, 1500); x = np.unique(np.r_[x, P[:, 0][P[:, 0] < x0]])
        f = np.clip((x - x0) / (l - x0), 0, 1); back = x - f * (l - a)             # station of the old shape
        y = np.interp(back, P[:, 0], P[:, 1]) + f * (l - a) * t
        s = (x - q[0]) / (l - q[0]); out['t' + name] = s; out['d' + name] = y - (q[1] + (out['yE'] - q[1]) * s)
    return out


def edge(w, al, ends, p, l, o):
    """Cavity from the sharp leading edge.  Next to the edge the discrete equations can have a second solution, with a
    pressure below the cavity pressure at the edge; other cells are tried until the checks pass."""
    last = err = None
    for k in (1., .5, 1.5, .25, 2., .75, 3.):
        q = {**o, 'hD': k * o['hD'], 'hN': k * o['hN']}
        for old in ([p] if p is not None else []) + [None]:
            try:
                z = walk(w, al, *ends, old, l, q) if old is not None else start(w, al, *ends, l, q)
            except ERR as e: err = e; continue
            last = z; z.edge_cell = q['hD']
            if summary(z)['min_wet_margin'] >= -1e-13: return z, o
    if last is None: raise err
    return last, o


def tail(l):
    """Cells and limits that grow with the length of the cavity, as in test7_plate.py."""
    return dict(hc=.03 * max(l, 2.), hE=.003 * max(l, 2.), dmax=.06 * max(l, 1.) ** .5, tol=2e-11 * max(l, 1.))


def walk(wall, al, su, sl, p, l, o):
    a, f = p.length, 1.5
    while abs(a - l) > 1e-12:
        b = min(l, a * f) if l > a else max(l, a / f)
        try:
            p = cp.supercavity(wall, al, su, sl, b, guess=longer(p, b, o['tunnel']), **{**o, **tail(b)}); a = b
        except ERR:
            f = 1 + .4 * (f - 1)
            if f < 1.03: raise
    return p


def main():
    kind, adeg, Ls = sys.argv[1], float(sys.argv[2]), [float(v) for v in sys.argv[3].split(',')]
    opt = dict(v.split('=') for v in sys.argv[4:])
    H, lam, amp, m = (float(opt.get(k, d)) for k, d in (('H', 0), ('lam', .15), ('amp', .6), ('m', 1)))
    mirror = kind in 'ED'; sg = -1 if mirror else 1; use(opt.get('sec', 'arc')); pre = 'parkin' if SEC == 'arc' else SEC
    w, t0, hd = section(mirror), time.time(), float(opt.get('hd', .0002))
    px, py = (float(v) for v in opt.get('pivot', '.5,.08').split(','))
    ends = {'A': (0., w.smin), 'B': (w.knee, w.smin), 'C': (w.knee, w.smin), 'E': (0., w.knee), 'D': (w.smax, w.knee)}[kind]
    rows, p, q, sE = [], None, None, float(opt.get('bub', .05))
    os.makedirs('results', exist_ok=True)
    name = lambda a, l: '%s_a%g_H%g_l%g%s' % (kind, a, H, l, opt.get('tag', '') if 'm' in opt or lam != .15 or amp != .6 else '')

    def opts(al, l):
        T = cp.Tunnel(H, al, (px, sg * py)) if H else None
        return {**dict(m=m, lam=lam, amp=amp, tunnel=T, hD=hd), **tail(l)}

    path = [(adeg, l) for l in Ls]
    if 'to' in opt:                                          # march in incidence at the first length, states kept every half degree
        a1 = float(opt['to']); k = int(round(2 * abs(a1 - adeg))); path = [(adeg + (a1 - adeg) * i / k, Ls[0]) for i in range(k + 1)]
    if 'state' in opt: q = load(opt['state'])
    print('%s alpha %g H %g pivot %g,%g closure %g/%g mesh %g; knee (%.4f, %.4f), arc length %.4f' % (kind, adeg, H, px, py, lam, amp, m, KX, KY, abs(w.smin if not mirror else w.smax)), flush=True)
    for a, l in path:
        try:
            al = sg * np.radians(a); o = opts(al, l)
            if kind in 'AE': p, _ = edge(w, al, ends, p, l, {**o, 'hN': float(opt.get('hn', hd))})
            elif kind == 'B': p = start(w, al, *ends, l, {**o, 'hN': hd}) if p is None else walk(w, al, *ends, p, l, {**o, 'hN': hd})
            elif q is None:
                p = start(w, al, *ends, l, {**o, 'hN': hd}); q, sE = bubble(w, al, ends, l, sE, cp.super_guess(p), first_bubbles(sE, p.qc), o); q.sE = sE
            else: q = follow(w, ends, q, al, l, opts)
            z = p if kind in 'ABE' else q; r = summary(z)
            for c in ('CL', 'CMLE', 'CL_wetted', 'CMLE_wetted'): r[c] *= sg
            r.update(l=l, kind=kind, alpha=a); rows.append(r)
            print('%s %g l %6.2f end %6.2f sigma %.5f CL %+.4f CD %.4f CDmom %.4f margin %+.1e @%.3f,%.3f gap %+.1e@%.3f %+.1e rear %+.3f %+.3f stag %s%s vn %.0e n %d it %d t %.0f %s' % (kind, a, l, r['length'], r['sigma'], r['CL'], r['CD'], H * (np.sqrt(1 + r['sigma']) - 1) ** 2, r['min_wet_margin'], *r['min_wet_margin_at'],
                  r['min_gap_upper'], r.get('min_gap_upper_x', 0), r['min_gap_lower'], r['gap_rear_upper'], r['gap_rear_lower'], ' '.join('%.4f,%.4f' % tuple(v) for v in r['stagnation']), '' if kind in 'ABE' else ' bubble %.4f A %.2f h %.0e..%.0e dq %+.0e' % (r['bubble_end'], r['bubble_A'], r['bubble_min_h'], r['bubble_max_h'], r['dq']), r['rms_vn_mid'], r['nodes'], r['iterations'], time.time() - t0, ('knee %+.1e ' % r['gap_knee'] if 'gap_knee' in r else '') + ('ok' if r['ok'] else 'REJECTED')), flush=True)
            if 'save' in opt: np.savez_compressed('%s/%s_%s.npz' % (opt['save'], pre, name(a, l)), X=z.X * [1, sg], gam=z.gam, qc=z.qc, alpha=al * sg, **{k: getattr(z, k) for k in ('iDu', 'iDl', 'iE', 'iD', 'xT') if hasattr(z, k)})
            if kind in 'CD' and 'keep' in opt: keep(z, '%s/state_%s.npz' % (opt['keep'], name(a, l)))
        except ERR as e:
            print(kind, a, 'l', l, 'FAILED', repr(e)[:200], flush=True)
            if kind in 'CD': break
        json.dump(dict(kind=kind, alpha=adeg, H=H, pivot=[px, py], lam=lam, amp=amp, m=m, rows=rows), open('results/%s_%s_a%g_H%g%s.json' % (pre, kind, adeg, H, opt.get('tag', '')), 'w'), indent=1)


def first_bubbles(s, qc):
    t = np.linspace(0, 1, 400)
    return [dict(t=t, h=a * s * 4 * t ** .8 * (1 - t) ** 1.5, sE=s, qb=q, b=A * q) for a in (.06, .12, .03) for q in (qc, 1.2 * qc) for A in (.5, .3)]


def bubble(w, al, ends, l, sE, g, starts, o, spread=.1):
    """Length of the leading-edge cavity for which both cavities have the same pressure (secant in the logarithm).
    g: starting shape of the rear cavity, starts: starting shapes of the leading-edge cavity."""
    mem, top = dict(g=g), .98 * abs(w.knee if ends[0] > 0 and w.knee > 0 else w.smax)

    def solve(s):
        err = None
        for b in [mem['b']] if 'b' in mem else starts:
            try:
                p = two_cavities(w, al, *ends, l, s, guess=mem['g'], bubble=b, **o)
                if np.min(p.h[1:-1]) < -1e-9: err = RuntimeError('negative thickness'); continue
                mem['b'], mem['g'] = bubble_guess(p), cp.super_guess(p); return p
            except ERR as e: err = e
        raise err

    s0 = min(sE, top); f0 = (lambda p: p.qb - p.qc)(solve(s0))
    s1 = min(s0 * (1 + spread if f0 > 0 else 1 - spread), top); trace = [(s0, f0)]
    for it in range(25):
        p1 = solve(s1); f1 = p1.qb - p1.qc; trace.append((s1, f1))
        if abs(f1) < 1e-6: return p1, s1
        d = -f1 * (np.log(s1) - np.log(s0)) / (f1 - f0) if f1 != f0 else .1
        s0, f0, s1 = s1, f1, s1 * np.exp(np.clip(d, -.35, .35))
        if s1 > top: s1 = .5 * (s0 + top)
    raise RuntimeError('bubble length not found: %s' % ' '.join('%.4f:%+.1e' % v for v in trace[-6:]))


def follow(w, ends, q, al, l, opts, first=1., least=1 / 64):
    """Carry a two-cavity solution to another incidence and cavity length (both change along a straight path); the step
    is halved when Newton's method fails.  The new starting shape comes from the last solution, the length of the
    leading-edge cavity is extrapolated from the last two."""
    a0, l0, t, dt, hist = q.alpha, q.length, 0., first, [(0., np.log(q.sE))]
    while t < 1 - 1e-12:
        u = min(1., t + dt); a, b = a0 + (al - a0) * u, float(np.exp(np.log(l0) + (np.log(l) - np.log(l0)) * u))
        if u == 1.: a, b = al, l
        o = opts(a, b)
        try:
            g = longer(q, b, o['tunnel']); g['yE'] += b * (np.tan(a) - np.tan(q.alpha))
            s = hist[-1][1] if len(hist) < 2 else hist[-1][1] + (u - t) * (hist[-1][1] - hist[-2][1]) / (hist[-1][0] - hist[-2][0])
            z, s = bubble(w, a, ends, b, float(np.exp(np.clip(s, hist[-1][1] - .5, hist[-1][1] + .5))), g, [bubble_guess(q)], o, .03)
            if max(np.max(np.abs(z.h)), 1e-9) > .4 * s: raise RuntimeError('leading-edge cavity too thick')
        except ERR as e:
            dt *= .5
            if dt < least: raise RuntimeError('path stopped at %.3f of the way (%s)' % (t, repr(e)[:90]))
            continue
        q, t = z, u; hist.append((t, np.log(s))); dt = min(1.5 * dt, 1.)
    return q


def keep(q, f):
    np.savez_compressed(f, **{k: getattr(q, k) for k in ('X', 'gam', 'iDu', 'iDl', 'iE', 'iD', 'length', 'alpha', 'qc', 'qb', 'b', 's2', 'sE', 'h', 'xT')})


def load(f):
    from types import SimpleNamespace
    z = np.load(f); return SimpleNamespace(**{k: z[k] if z[k].ndim else z[k].item() for k in z.files})


if __name__ == '__main__':
    main()
