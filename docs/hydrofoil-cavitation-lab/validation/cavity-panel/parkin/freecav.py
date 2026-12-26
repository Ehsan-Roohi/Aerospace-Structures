"""Cavity from the sharp leading edge and from the lower rear corner (pattern A of parkin.py) with a free contour.

parkin.py stores the cavity surface as a height over the chord.  A free streamline that leaves a sharp edge first runs ahead of
the edge and then turns back.  A height over the chord cannot follow that; from about 30 degrees the error in the first cell fails
the check of the normal velocity.  Here the problem is set up in axes along the stream with the leading edge as origin, the nodes
of the surfaces move along the normals of the last shape, and after every solution they are spaced again along the new arc.
Behind the section both surfaces share their stations and move across the stream.  Kernel, closure, Newton solver, treatment of the
closed tail and the acceptance limits are those of cavpanel.py.  One condition is added: the closure zone starts behind the
section (closure_behind).  Lengths are distances along the stream from the leading edge.

usage: freecav.py <alpha deg> <lengths, comma separated> [sec=arc|wedge] [H=5.889] [pivot=.5,.08] [lam=.15] [amp=.6] [m=1] [hd=2e-4] [from=15] [first=3] [tag=] [save=<folder>]"""
import json, os, sys, time
import numpy as np
from scipy.interpolate import CubicSpline
import cavpanel as cp, parkin as pk

ERR = (RuntimeError, np.linalg.LinAlgError)


def turn(P, a):
    """Points in axes turned by a (chord axes -> stream axes); turn(P, -a) goes back."""
    return np.asarray(P, float) @ np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])


class Arc:
    """Free surface from its edge on: cubic spline in the square root of the arc length, because its curvature at the edge goes
    like one over that root."""

    def __init__(self, P):
        P = P[np.r_[True, np.hypot(*np.diff(P, axis=0).T) > 0]]
        s = np.r_[0., np.cumsum(np.hypot(*np.diff(P, axis=0).T))]
        for _ in range(2):                                    # arc length of the curve instead of the polyline
            f = CubicSpline(np.sqrt(s), P); g, w = np.polynomial.legendre.leggauss(5); t = np.sqrt(s)
            q = .5 * (t[1:] + t[:-1])[:, None] + .5 * np.diff(t)[:, None] * g
            s = np.r_[0., np.cumsum(.5 * np.diff(t) * np.sum(w * np.hypot(*np.moveaxis(f(q, 1), 2, 0)), axis=1))]
        self.s, self.f, self.P = s, CubicSpline(np.sqrt(s), P), P

    def at(self, s):
        return self.f(np.sqrt(s))

    def normal(self, s):
        d = self.f(np.sqrt(s), 1); d = d / np.hypot(d[:, 0], d[:, 1])[:, None]
        return np.c_[-d[:, 1], d[:, 0]]

    def station(self, x):
        """Arc length where the surface passes x for the last time."""
        j = np.flatnonzero(self.P[:, 0] <= x)[-1]; lo, hi = self.s[j], self.s[min(j + 1, len(self.s) - 1)]
        for _ in range(60):
            c = .5 * (lo + hi); lo, hi = (c, hi) if self.at(np.array([c]))[0, 0] <= x else (lo, c)
        return .5 * (lo + hi)


def problem(w, al, l, S, o):
    """Contour and unknowns for the starting shape S = dict(up, lo, qc), polylines from the two edges to the contour end."""
    hD, hT, hw, hc, hE, growth, m, lam, amp = (o[k] for k in ('hD', 'hT', 'hw', 'hc', 'hE', 'growth', 'm', 'lam', 'amp'))
    sw = cp.spaced(0., w.smin, [(0., hD), (w.smin, hT)], hw, growth, m); W = turn(w.pos(sw), al)
    x1 = max(W[-1, 0], turn([[pk.KX, pk.KY]], al)[0, 0], turn(w.pos(np.array([w.smax])), al)[0, 0])
    xT = l * (1 - lam); xc = max(xT, x1 + .1 * (l - x1)); xb = min(xc, xT)
    aft = cp.spaced(l, xc, [(l, hE), (xT, 4 * hE)], hc, growth, m); h0 = aft[-2] - aft[-1]
    f = lambda x: np.maximum(x - xT, 0) / (l - xT)
    side = []
    for P, h in ((S['up'], hD), (S['lo'], hT)):
        A = Arc(P); sc = A.station(xc)
        feats = [(0., h), (sc, h0 * m)] + ([(A.station(xT), 4 * hE)] if xT < xc and xT > P[0, 0] else [])
        s = cp.spaced(0., sc, feats, hc, growth, m)[:-1]; Q = A.at(s); Q[0] = P[0]; n = A.normal(s[1:])
        xa = P[0, 0] + .5 * (xb - P[0, 0]); u = np.clip((Q[1:, 0] - xa) / max(xb - xa, 1e-9), 0, 1); u = u * u * (3 - 2 * u)
        n = n * (1 - u)[:, None] + np.c_[0 * u, u]; n /= np.hypot(n[:, 0], n[:, 1])[:, None]
        side.append((Q, n, np.interp(aft, P[:, 0], P[:, 1])))
    (Qu, nu, yu), (Ql, nl, yl) = side
    yu[0] = yl[0] = .5 * (yu[0] + yl[0])
    X = np.vstack([np.c_[aft, yu], Qu[::-1], W[1:-1], Ql, np.c_[aft, yl][::-1]])
    iDu = len(aft) + len(Qu) - 1; iDl = iDu + len(W) - 1; n = len(X) - 1
    X[iDu], X[iDl] = W[0], W[-1]
    law = {i: (-1., float(f(X[i, 0]))) for i in range(iDu + 1)}; law.update({i: (1., -float(f(X[i, 0]))) for i in range(iDl, n + 1)})
    k = len(aft)
    move = [((i,), (0., 1.)) for i in range(1, k)] + [((k + j,), tuple(d)) for j, d in enumerate(nu[::-1])]
    move += [((iDl + 1 + j,), tuple(d)) for j, d in enumerate(nl)] + [((i,), (0., 1.)) for i in range(n - k + 1, n)] + [((0, n), (0., 1.))]
    p = cp.CavityProblem(X, 0., np.arange(iDu + 1, iDl), law, move, False, False, A=amp, qc=S['qc'], tunnel=o['tunnel'])
    p.iDu, p.iDl, p.sw, p.x1, p.xT, p.length, p.al, p.wall, p.kind, p.lam = iDu, iDl, sw, x1, xT, l, al, w, 'super', lam
    return p


def shape(p):
    return dict(up=p.X[:p.iDu + 1][::-1].copy(), lo=p.X[p.iDl:].copy(), qc=p.qc)


def solve(w, al, l, S, o, passes=6, near=2e-4):
    """Solve and space the nodes again until the shape no longer moves between two meshes."""
    kw = {k: o[k] for k in ('dmax', 'tol')}
    for k in range(passes):
        p = problem(w, al, l, S, o); X0 = p.X.copy(); p.init_gamma(); p.solve(**kw); cp.settle_tail(p, **kw)
        p.moved, p.passes, S = float(np.max(np.hypot(*(p.X - X0).T))), k + 1, shape(p)
        if k and p.moved < near * max(1., l / 4): return p
    raise RuntimeError('the shape still moves by %.1e' % p.moved)


def options(al, l, H=0., pivot=(.5, .08), m=1., lam=.15, amp=.6, hd=2e-4, **k):
    T = cp.Tunnel(H, 0., tuple(turn([pivot], al)[0])) if H else None
    return {**dict(m=m, lam=lam, amp=amp, tunnel=T, hD=hd, hT=2e-4, hw=.03, growth=.12), **pk.tail(l)}


def reshaped(S, w, a0, l0, a1, l1):
    """Starting shape for another incidence and length: the lower edge moves with the section, both surfaces are stretched
    behind the front third of the section."""
    e0, e1 = (turn(w.pos(np.array([w.smin])), a)[0] for a in (a0, a1)); out = dict(qc=S['qc'])
    for k in ('up', 'lo'):
        P = S[k].copy()
        if k == 'lo': P += (e1 - e0) * np.maximum(1 - 1.5 * (P[:, :1] - e0[0]) / (l0 - e0[0]), 0)
        x0 = .3 if k == 'up' else e1[0]
        P[:, 0] += (l1 - P[-1, 0]) * np.clip((P[:, 0] - x0) / (P[-1, 0] - x0), 0, 1); out[k] = P
    return out


def march(w, p, al, l, opts, lam=None, least=1 / 64):
    """Carry a solution to another incidence, length and closure zone along a straight path; the step is halved when Newton's
    method fails."""
    a0, l0, c0, t, S = p.al, p.length, p.lam, 0., shape(p); a, b = a0, l0; lam = c0 if lam is None else lam
    dt = min(1., np.radians(5) / max(abs(al - a0), 1e-9), np.log(1.5) / max(abs(np.log(l / l0)), 1e-9), .08 / max(abs(lam - c0), 1e-9))
    while t < 1 - 1e-12:
        u = min(1., t + dt); a1, l1, c1 = a0 + (al - a0) * u, float(np.exp(np.log(l0) + np.log(l / l0) * u)), c0 + (lam - c0) * u
        if u == 1.: a1, l1, c1 = al, l, lam
        try: q = solve(w, a1, l1, reshaped(S, w, a, b, a1, l1), {**opts(a1, l1), 'lam': c1})
        except ERR as e:
            dt *= .5
            if dt < least: raise RuntimeError('path stopped at alpha %.2f l %.3f: %r' % (np.degrees(a), b, repr(e)[:80]))
            continue
        p, S, t, a, b = q, shape(q), u, a1, l1; dt *= 1.4
    return p


def first(w, al, l, H, pivot, m, lam, amp, hd):
    """Solution of parkin.py as starting shape, turned into stream axes."""
    T = cp.Tunnel(H, al, pivot) if H else None
    q, _ = pk.edge(w, al, (0., w.smin), None, l, {**dict(m=min(m, 1.), lam=lam, amp=amp, tunnel=T, hD=2e-4, hN=2e-4), **pk.tail(l)})
    X = turn(q.X, al); return dict(up=X[:q.iDu + 1][::-1], lo=X[q.iDl:], qc=q.qc), float(X[0, 0]), q


def summary(p):
    """Loads on the wetted face and the checks of parkin.summary, in stream axes; gaps against the section in chord axes."""
    X, g, w, n = p.X, p.gam, p.wall, len(p.X) - 1; f = p.qc ** 2 - g ** 2; k = np.arange(p.iDu, p.iDl + 1)
    r = dict(l=p.length, lam=p.lam, alpha=float(np.degrees(p.al)), sigma=float(p.qc ** 2 - 1), nodes=n, residual=float(p.history[-1]), passes=p.passes, moved=p.moved)
    d, q, c = np.diff(X[k], axis=0), .5 * (f[k][1:] + f[k][:-1]), .5 * (X[k][1:] + X[k][:-1])
    r['CD'], r['CL'], r['CMLE'] = float(-np.sum(q * d[:, 1])), float(np.sum(q * d[:, 0])), float(-np.sum(q * np.sum(c * d, axis=1)))
    j = k[1:-1][int(np.argmin(f[k[1:-1]]))]; r['min_wet_margin'], r['min_wet_margin_s'] = float(f[j]), float(-p.sw[j - p.iDu])
    a, s = g[k], -p.sw; z = np.flatnonzero(a[:-1] * a[1:] <= 0); r['stagnation'] = [float(s[i] - a[i] * (s[i + 1] - s[i]) / (a[i + 1] - a[i])) for i in z]
    r['length'], _, r['max_cavity_thickness'] = cp.cavity_end(X, p.iDu, p.iDl); r['ahead'] = float(-np.min(X[:p.iDu + 1, 0])); r['edge_cell'] = float(np.hypot(*(X[p.iDu + 1] - X[p.iDu])))
    U, B = turn(X[:p.iDu + 1][::-1], -p.al), turn(X[p.iDl:], -p.al)             # chord axes
    u = U[1:][(U[1:, 0] > 0) & (U[1:, 0] < 1)]; r['min_gap_upper'] = float(np.min(u[:, 1] - w.y_side(u[:, 0], 1))) if len(u) else 0.
    top = int(np.argmin(U[:, 0])); over = lambda x: np.interp(x, U[top:, 0], U[top:, 1])                  # the part behind the front-most point
    r['gap_knee'] = float(over(pk.KX) - pk.KY); r['gap_rear_upper'] = float(over(1.) - w.pos(w.smax)[1])
    v = B[1:][(B[1:, 0] < 1) & (B[1:, 1] < pk.KY)]                              # at a steep incidence the lower surface passes above the section
    r['min_gap_lower'] = float(np.min(w.y_side(v[:, 0], -1) - v[:, 1])) if len(v) else 0.
    d = np.diff(X, axis=0); ds = np.hypot(d[:, 0], d[:, 1]); no = np.stack([d[:, 1], -d[:, 0]], axis=1) / ds[:, None]
    vn = np.sum(cp.velocity(.5 * (X[1:] + X[:-1]) + 1e-7 * ds[:, None] * no, X, g, 0., p.tunnel) * no, axis=1)
    r['rms_vn_mid'], r['max_vn_mid'] = float(np.sqrt(np.sum(vn ** 2 * ds) / np.sum(ds))), float(np.max(np.abs(vn)))
    e = vn ** 2 * ds / np.sum(vn ** 2 * ds); xm = .5 * (X[1:, 0] + X[:-1, 0]); i = np.arange(n)
    r['vn_share'] = dict(edge=float(e[p.iDu - 1]), upper_front=float(np.sum(e[(i < p.iDu - 1) & (xm < p.x1)])), wet=float(np.sum(e[(i >= p.iDu) & (i < p.iDl)])), closure=float(np.sum(e[(xm > p.xT) & ((i < p.iDu) | (i >= p.iDl))])))
    r['closure_behind'] = bool(p.xT >= p.x1 - 1e-12)                                                 # else the closure zone would load the section
    r['ok'] = bool(r['closure_behind'] and r['min_wet_margin'] >= -1e-13 and r['rms_vn_mid'] <= 3e-3 and min(r[c] for c in ('min_gap_upper', 'min_gap_lower', 'gap_knee', 'gap_rear_upper')) >= -1e-13)
    return r


def main():
    adeg, Ls = float(sys.argv[1]), [float(v) for v in sys.argv[2].split(',')]; opt = dict(v.split('=') for v in sys.argv[3:])
    H, lam, amp, m, hd, a0, l0 = (float(opt.get(k, d)) for k, d in (('H', 0), ('lam', .15), ('amp', .6), ('m', 1), ('hd', 2e-4), ('from', 15), ('first', 3)))
    pk.use(opt.get('sec', 'arc')); w = pk.section(); pivot = tuple(float(v) for v in opt.get('pivot', '.5,.08').split(',')); t0 = time.time(); os.makedirs('results', exist_ok=True)
    opts = lambda al, l: options(al, l, H, pivot, m, .15, amp, hd); name = '%s_a%g_H%g%s' % (pk.SEC, adeg, H, opt.get('tag', ''))
    a = np.radians(min(a0, adeg) if adeg < a0 else a0); S, l, q = first(w, a, l0, H, pivot, m, .15, amp, hd); old = pk.summary(q)
    print('parkin.py  alpha %5.2f end %.3f sigma %.5f CL %.5f CD %.5f CM %.5f vn %.1e ok %s t %.0f' % (np.degrees(a), l, old['sigma'], old['CL'], old['CD'], old['CMLE'], old['rms_vn_mid'], old['ok'], time.time() - t0), flush=True)
    p, e = solve(w, a, l, S, {**opts(a, l), 'm': min(m, 1.), 'hD': max(hd, 2e-4)}), max(hd, 2e-4)
    while e > hd: e = max(hd, e / 3); p = solve(w, a, l, shape(p), {**opts(a, l), 'm': min(m, 1.), 'hD': e})     # finer cells from the last shape
    p = solve(w, a, l, shape(p), opts(a, l)); p = march(w, p, np.radians(adeg), l, opts); mid = p = march(w, p, np.radians(adeg), l, opts, lam); rows = []
    for part in (sorted(v for v in Ls if v >= l), sorted((v for v in Ls if v < l), reverse=True)):
        p = mid
        for v in part:
            try: p = march(w, p, np.radians(adeg), v, opts)
            except ERR as e: print('alpha %g l %g FAILED %s' % (adeg, v, repr(e)[:160]), flush=True); break
            r = summary(p); rows.append(r); rows.sort(key=lambda r: -r['l'])
            print('alpha %g l %6.3f end %6.3f sigma %.5f CL %.4f CD %.4f CM %.4f cp %.4f margin %+.1e ahead %.4f gap %+.1e %+.1e %+.1e vn %.1e (edge %.2f front %.2f wet %.2f closure %.2f) stag %s n %d passes %d %s t %.0f' % (adeg, v, r['length'], r['sigma'], r['CL'], r['CD'], r['CMLE'],
                  r['CMLE'] / np.hypot(r['CL'], r['CD']), r['min_wet_margin'], r['ahead'], r['min_gap_upper'], r['gap_knee'], r['gap_rear_upper'], r['rms_vn_mid'], *(r['vn_share'][c] for c in ('edge', 'upper_front', 'wet', 'closure')), ' '.join('%.5f' % s for s in r['stagnation']), r['nodes'], r['passes'], 'ok' if r['ok'] else 'REJECTED', time.time() - t0), flush=True)
            if 'save' in opt: np.savez_compressed('%s/free_%s_l%g.npz' % (opt['save'], name, v), X=turn(p.X, -p.al), gam=p.gam, qc=p.qc, alpha=p.al, iDu=p.iDu, iDl=p.iDl, xT=p.xT)
            json.dump(dict(section=pk.SEC, alpha=adeg, H=H, pivot=pivot, lam=lam, amp=amp, m=m, hd=hd, rows=rows), open('results/free_%s.json' % name, 'w'), indent=1)


if __name__ == '__main__':
    main()
