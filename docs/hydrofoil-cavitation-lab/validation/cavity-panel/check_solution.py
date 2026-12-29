"""One condition solved by both programs.

usage: node ../test-cavity-panel.cjs json <naca> <alpha> <speed m/s> [mesh = 1] > solution.json
       python check_solution.py solution.json [...]
The Python implementation starts from the detachment points and the length of each solution of the page, all shifted by one
percent, and from its own rough cavity shape. It converges its own equations, detachment condition, closure zone and cavitation
number. The values and the differences are printed, and written to check_<name>.json. Supercavities with a partial cavity on
the other side and pairs of partial cavities are left out: cavpanel.py has no second cavity."""
import json, sys, time
import numpy as np
import cavpanel as cp

ERR = (RuntimeError, np.linalg.LinAlgError)
NAME = {'partial': 'partial', 'upper': 'super, upper', 'both': 'super, both'}


def from_one_side(w, al, su, sl, l, o):
    """Cavity on both sides, started from the one on the upper side only: the lower surface leaves the wall at sl, follows it to
    the trailing edge and continues along the lower surface of the one-sided cavity."""
    try: q = cp.solve_supercavity(w, al, su, None, length=l, m=1.0, **{**o, 'two_sided': False})
    except ERR: q = cp.solve_supercavity(w, al, su, None, length=l, m=1.0, **{**o, 'two_sided': False, 'closure': 'linear'})
    d, (xD, yD), L, lx, ly = cp.super_guess(q), w.pos(sl), q.length, q.X[q.iDl:, 0], q.X[q.iDl:, 1]
    xs = np.r_[np.linspace(xD, 1, 200), lx[lx > 1]]; d['tl'] = (xs - xD) / (L - xD)
    d['dl'] = np.where(xs <= 1, w.y_lower(np.minimum(xs, 1)), np.interp(xs, lx, ly)) - (yD + (d['yE'] - yD) * d['tl'])
    return cp.solve_supercavity(w, al, q.sDu, sl, length=l, guess=d, m=1.0, **o)


def solve(w, al, sigma, q, xu, xl, off=1.01):
    hn = lambda h: min(h, h / .01578 * w.nose)                     # cell at the nose, reduced for thin noses
    m, l = float(q['m']), q['length']
    if q['regime'] == 'partial':
        run = lambda l, sD, g, m: cp.solve_partial(w, al, w.s_upper(l), sD, guess=g, m=m, sigma0=sigma, hD=.0003, hN=hn(.0015), hrel=.021, hE=min(.004, .015 * l), hc=min(.015, .08 * l), closure='round')
        a = run(l * off, w.s_upper(xu * off), None, 1.0)
        if m != 1: a = run(l * off, a.sD, cp.partial_guess(a), m)
        fa, la, lb = a.qc ** 2 - 1 - sigma, l * off, l * off * 1.01
        for _ in range(12):                                        # secant search for the length
            b = run(lb, a.sD, cp.partial_guess(a), m)
            fb = b.qc ** 2 - 1 - sigma
            if abs(fb) < 1e-8: break
            a, fa, la, lb = b, fb, lb, lb - fb * (lb - la) / (fb - fa)
        return b
    two = q['regime'] == 'both'
    o = dict(two_sided=two, hN=hn(.003), hrel=.03, hc=.06 * max(1, l / 8), closure='round')
    sl = w.s_lower(xl / off) if two else None
    try: p = cp.solve_supercavity(w, al, w.s_upper(xu * off), sl, length=1 + (l - 1) * off, m=1.0, **o)
    except ERR:                                                    # the rough shape suits long cavities better: down from there
        p = None
        for far in (1.5, 2.0, 3.0, 5.0):
            try: p = cp.solve_supercavity(w, al, w.s_upper(xu * off), sl, length=1 + (l - 1) * far, m=1.0, **o)
            except ERR: continue
            break
        if p is None and not two: raise
        if p is None: p = from_one_side(w, al, w.s_upper(xu * off), sl, 1 + (l - 1) * off, o)
        while p.length > (1 + (l - 1) * off) * (1 + 1e-9):
            p = cp.solve_supercavity(w, al, p.sDu, p.sDl if two else None, length=max(1 + (l - 1) * off, 1 + (p.length - 1) * .85), guess=cp.super_guess(p), m=1.0, **o)
    return cp.solve_supercavity(w, al, p.sDu, p.sDl if two else None, length=p.length, sigma=sigma, guess=cp.super_guess(p), m=m, tol=2e-7, **o)


for f in sys.argv[1:]:
    c = json.loads([v for v in open(f, encoding='utf-8').read().splitlines() if v.startswith('{')][-1]); n, out = c['naca'], []
    for q in c['solutions']:
        head = 'NACA %s %g deg sigma %.6f %-8s' % (n, c['alpha'], c['sigma'], q['regime'])
        if q['regime'] not in NAME: print(head + ' left out'); continue
        # a cavity on the lower side is one on the upper side of the mirrored section at the opposite incidence
        s, t0 = -1 if q.get('side') == 'lower' else 1, time.time()
        w = cp.naca4(int(n[2:]) / 100, camber=s * int(n[0]) / 100, position=int(n[1]) / 10 or .4)
        xu, xl = (q['xDu'], q['xDl']) if s > 0 else (q['xDl'], q['xDu'])
        try: r = cp.report(solve(w, np.radians(s * c['alpha']), c['sigma'], q, xu, xl))
        except ERR as e: print(head + ' FAILED ' + str(e)[:90]); continue
        r.update(regime=NAME[q['regime']], side=q.get('side'), CL=s * r['CL'], mesh=q['m']); out.append(r)
        print(head + ' page l %.5f CL %+.5f CD %.5f zone %.5f | python minus page: l %+.1e CL %+.1e CD %+.1e zone %+.1e | sigma %.7f margins %+.1e %+.1e %.0f s' % (
            q['length'], q['CL'], q['CD'], q['zone'], r['length'] - q['length'], r['CL'] - q['CL'], r['CD'] - q['CD'], r['zone'] - q['zone'], r['sigma'], r['min_margin_upper'], r['min_margin_lower'], time.time() - t0), flush=True)
    name = 'check_%s_a%g_s%.5f.json' % (n, c['alpha'], c['sigma'])
    json.dump(dict(naca=n, alpha=c['alpha'], sigma=c['sigma'], U=c.get('U'), solutions=out), open(name, 'w'), indent=1)
