"""Steady inviscid solution of a symmetric NACA four-digit section at a given speed.

usage: solve_speed.py <speed m/s> [alpha deg = 4] [mesh factor = 1] [thickness = 0.12] [linear]
The cavity end is rounded, as in version 0.4.0 of the page; 'linear' takes the pressure recovery of the earlier versions.
Water at 20 C and 1 atm: sigma = 198.337/U^2.  The regime is found, not prescribed:
  wetted             sigma above the suction peak of the wetted section
  partial            cavity closed on the section (exists only above a minimum sigma)
  super, upper       cavity closed behind the section, lower side wetted
  super, both        both sides detached
A solution is accepted only if the pressure on the wetted wall is nowhere below vapour pressure and
the cavity does not cut the section, with a roundoff allowance only.  Where two steady solutions
exist both are reported.
'unsteady range' marks 0.75 < l/c < 4/3, where experiments show an oscillating cavity (Brennen
1995, section 8.8): there the steady solution is a reference state, not a prediction.
This search is simpler than the one of the browser version: it can stop UNRESOLVED where that one finds a solution.
The result is also written to results/ in the current folder."""
import json, os, sys, time
import numpy as np
import cavpanel as cp

K = 0.4958423469910795 * 400
law = 'linear' if sys.argv[-1] == 'linear' else 'round'
arg = [float(v) for v in sys.argv[1:] if v != 'linear'] + [None] * 4
if arg[0] is None or not arg[0] > 0: sys.exit('usage: solve_speed.py <speed m/s> [alpha deg = 4] [mesh factor = 1] [thickness = 0.12] [linear]')
if arg[1] is not None and not 0 < arg[1] <= 10: sys.exit('This driver covers incidences above 0 and up to 10 degrees. The browser version also covers 0 and negative incidence.')
U, adeg, m, t = arg[0], arg[1] or 4.0, arg[2] or 1.0, arg[3] or 0.12
sig, al, w, t0 = K / U ** 2, np.radians(adeg), cp.naca4(t), time.time()
ERR = (RuntimeError, np.linalg.LinAlgError)
hn = lambda h: min(h, h / .01578 * 1.1019 * t * t)                 # cell at the nose, reduced for thin noses
HS = dict(hN=hn(.003), hrel=.03, closure=law)


def ok(r):
    """Cp + sigma >= 0 on every wetted node and no negative gap between cavity and section (roundoff only)."""
    return (min(r['min_margin_upper'], r['min_margin_lower']) >= -1e-13
            and min(r.get('min_clearance_upper', 0), r.get('min_clearance_lower', 0), r.get('min_h', 0)) >= -1e-13)


def wetted():
    s = cp.spaced(w.smax, w.smin, [(w.smax, .004), (0., hn(.0015)), (w.smin, .004)], .02, .1, 4)
    X = w.pos(s); X[-1] = X[0]
    g, _ = cp.solve_wetted(X, al); c = 1 - g ** 2; i = int(np.argmin(c)); f = cp.section_forces(X, c, al)
    return dict(regime='wetted', CL=f['CL'], CD=f['CD'], cp_min=float(c[i]), s=float(s[i]), length=0.0, sigma=sig)


def partial(sD):
    """Follow the cavity from short to long; sigma falls to a minimum and then rises again."""
    g, a = None, None
    run = lambda l, m: cp.solve_partial(w, al, w.s_upper(l), sD, guess=g, m=m, sigma0=max(sig, .9), hD=.0003, hN=hn(.0015), hrel=.021, hE=min(.004, .015 * l), hc=min(.015, .08 * l), closure=law)
    for l in np.r_[.05, np.arange(.10, .93, .04)]:
        p = run(l, 1.0); g, sD, s = cp.partial_guess(p), p.sD, p.qc ** 2 - 1
        if a and s > a[1]:
            return None, a[1]                                      # target below the minimum
        if s <= sig:
            if a is None: return None, None                       # shorter than 5 % chord
            b = (l, s); break
        a = (l, s)
    else:
        return None, a[1]
    for _ in range(12):
        l = a[0] + (sig - a[1]) * (b[0] - a[0]) / (b[1] - a[1])
        p = run(l, m); g, sD, s = cp.partial_guess(p), p.sD, p.qc ** 2 - 1
        if abs(s - sig) < 2e-6: break
        a, b = b, (l, s)
    return p, None


def supercavity(two, sp):
    x = (1.68 * sp, -w.s_upper(.135), 2.0) if two else (1.24 * sp, None, 1.2)
    p = cp.solve_supercavity(w, al, x[0], x[1], length=x[2], two_sided=two, m=1.0, **HS)
    s, f = p.qc ** 2 - 1, 1.35
    while True:                                                    # continuation in sigma
        s2 = sig if abs(np.log(sig / s)) <= np.log(f) else s * (f if sig > s else 1 / f)
        last = s2 == sig
        try:
            p = cp.solve_supercavity(w, al, p.sDu, p.sDl if two else None, length=p.length * (s / s2) ** (1.0 if two else 0.1), sigma=s2,
                                     two_sided=two, guess=cp.super_guess(p), m=m if last else 1.0, **HS)
            s = s2
            if last: return p
        except ERR:
            f = 1 + .5 * (f - 1)
            if f < 1.02: raise


out, notes = [], []
wet = wetted()
if sig >= -wet['cp_min']:
    out.append(wet)
else:
    try:
        p, smin = partial(1.1 * wet['s'])
        if p is not None: r = cp.report(p); r['regime'] = 'partial'; out += [r] if ok(r) else []
        else: notes.append('no partial cavity: minimum sigma %.4f' % smin if smin else 'cavity shorter than 5% chord')
    except ERR as e: notes.append('partial: ' + str(e)[:90])
    for two in (False, True):
        if two and any(r['regime'].startswith('super') for r in out): break
        try:
            r = cp.report(supercavity(two, wet['s'])); r['regime'] = 'super, both' if two else 'super, upper'
            if ok(r): out.append(r)
            else: notes.append('%s rejected: margins %+.1e %+.1e, clearance %+.1e' % (r['regime'], r['min_margin_upper'], r['min_margin_lower'], min(r.get('min_clearance_upper', 0), r.get('min_clearance_lower', 0))))
        except ERR as e: notes.append(('super, both: ' if two else 'super, upper: ') + str(e)[:90])
print('U %.2f m/s  alpha %g deg  sigma %.5f  (inception sigma %.4f)  mesh %g  %.0f s' % (U, adeg, sig, -wet['cp_min'], m, time.time() - t0))
for r in out: print('  %-13s l/c %.4f  CL %.5f  CD %.5f  sigma %.6f' % (r['regime'], r['length'], r['CL'], r['CD'], r['sigma']) + ('' if r['regime'] == 'wetted' else '  xD %.5f  %.5f  margins %+.1e %+.1e' % (r['xD_upper'], r.get('xD_lower', 0), r['min_margin_upper'], r['min_margin_lower'])) + ('  unsteady range' if .75 < r['length'] < 4 / 3 else ''))
for s in notes: print('   -', s)
if not out: print('   UNRESOLVED')
os.makedirs('results', exist_ok=True)
json.dump(dict(U=U, alpha=adeg, m=m, sigma=sig, closure=law, solutions=out, notes=notes), open('results/speed_U%g_a%g_m%g.json' % (U, adeg, m), 'w'), indent=1)
