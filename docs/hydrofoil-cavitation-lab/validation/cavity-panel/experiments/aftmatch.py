"""Diagnostic, not a solution method: how far aft must the cavity on the upper side of NACA 4412 leave the wall for the
calculated lift to equal the measured lift, and what is the drag then?  The drag is not used in the search.
usage: aftmatch.py two <alpha> <sigma> <H> <measured CL> <measured CD> <measured CM>   both sides detached
       aftmatch.py one <alpha> <sigma> <H> <shifts, comma separated>          lower side wetted, table only
A last argument 'linear' takes the closure of the versions before 0.4.0 instead of the rounded end.
To be run where sweep.py and cavpanel.py are, with a folder logmatch for the results.
Ahead of the shifted point the liquid is below vapour pressure over a short distance, as upstream of a laminar separation."""
import json, sys
law = 'linear' if sys.argv[-1] == 'linear' else 'round'; sys.argv = [v for v in sys.argv if v != 'linear']
kind, alpha, target, H = sys.argv[1], float(sys.argv[2]), float(sys.argv[3]), float(sys.argv[4]); rest = sys.argv[5:]
flip = kind == 'two' and alpha < -1.5; sec, a = ('-4412', -alpha) if flip else ('4412', alpha); sgn = -1 if flip else 1
sys.argv = ['sweep.py', sec, repr(a), kind, '2'] + (['start=.2'] if kind == 'two' and not flip and a <= 1 else []) + (['H=%.7f' % H] if H else []) + ['end=' + law, 'tag=aftmatch%s_%g' % (kind, target)]
exec(compile(open('sweep.py').read(), 'sweep.py', 'exec'))
o = dict(tunnel=T, hN=hn(.003), hrel=.03, closure=law)


def at_sigma(smooth, g, su, sl, l):
    """cavity of the given cavitation number (secant in ln l against ln sigma). The mesh changes with the length, which can move sigma
    by 1e-5 between two neighbouring lengths; after 15 steps 2e-5 is accepted."""
    b = None
    for n in range(60):
        q = dict(o, hc=.06 * max(1, l / 8))
        p = cp.solve_supercavity(w, al, su, sl if kind == 'two' else None, length=l, two_sided=kind == 'two', guess=g, **q) if smooth else cp.supercavity(w, al, su, sl if kind == 'two' else w.smin, l, guess=g, **q)
        s = p.qc ** 2 - 1; g = cp.super_guess(p)
        if smooth: su, sl = p.sDu, p.sDl
        if abs(s - target) < (2e-6 if n < 15 else 2e-5): return p, g, su, sl, l
        k = -1.2 if b is None else (np.log(l) - np.log(b[0])) / (np.log(s) - np.log(b[1])); b = (l, s); l = float(np.exp(np.log(l) + np.clip(np.clip(k, -4, -.3) * np.log(target / s), -.35, .35)))
        if l > 60: raise RuntimeError('the tunnel chokes above this cavitation number')
    raise RuntimeError('length not found')


p, g, su, sl, l = at_sigma(True, g, su, sl, 2.); r = cp.report(p); x0 = r['xD_lower'] if flip else r['xD_upper']; xn = r['xD_upper'] if flip else r.get('xD_lower', 1)
name = 'alpha %g sigma %.3f H %.2f' % (alpha, target, H)
print('BASE  %s: upper %.4f lower %.4f CL %+.4f CD %.4f end %.3f' % (name, x0, xn, sgn * r['CL'], r['CD'], r['length']), flush=True)


def shifted(d, g, l):
    u, v = (su, w.s_lower(x0 + d)) if flip else (w.s_upper(x0 + d), sl)
    p, g, _, _, l = at_sigma(False, g, u, v, l); r = cp.report(p); m = r['min_margin_lower'] if flip else r['min_margin_upper']
    return sgn * r['CL'], r['CD'], r['length'], m, g, l, sgn * moment(p)


if kind == 'one':
    for d in [float(v) for v in rest[0].split(',')]:
        c = shifted(d, g, l); g, l = c[4], c[5]; print('SHIFT %s: %.3f chord | CL %+.4f CD %.4f end %.3f | lowest wetted Cp+sigma %.3f' % (name, d, *c[:4]), flush=True)
else:
    CL, CD, CM = map(float, rest); before = dict(CL=sgn * r['CL'], CD=r['CD'], CM=sgn * moment(p), length=r['length'], x_upper=x0, x_lower=xn); d0, f0 = 0., sgn * r['CL'] - CL; d = 0.
    while f0 < 0:
        d += .03; c = shifted(d, g, l); g, l = c[4], c[5]
        if c[0] - CL >= 0: d1, f1 = d, c[0] - CL; break
        d0, f0 = d, c[0] - CL
        if d > .5: raise RuntimeError('no shift found')
    else: raise SystemExit('MATCH %s: the calculated lift is already above the measured one' % name)
    for _ in range(12):
        d = d0 - f0 * (d1 - d0) / (f1 - f0); c = shifted(d, g, l); g, l = c[4], c[5]; f = c[0] - CL
        if abs(f) < 1e-5: break
        if f < 0: d0, f0 = d, f
        else: d1, f1 = d, f
    json.dump(dict(alpha=alpha, sigma=target, H=H, measured=dict(CL=CL, CD=CD, CM=CM), smooth=before, shifted=dict(shift=d, x_upper=x0 + d, CL=c[0], CD=c[1], CM=c[6], length=c[2], lowest_wetted_margin=c[3])), open('logmatch/match_%g_%g_H%g.json' % (alpha, target, H), 'w'), indent=1)
    print('MATCH %s: shift %.4f chord, upper detachment %.4f | CL %+.4f CD %.4f end %.3f | measured CL %+.4f CD %.4f | drag before %+.1f %% after %+.1f %% | CM before %+.4f after %+.4f measured %+.4f | lowest wetted Cp+sigma %.3f' % (name, d, x0 + d, *c[:3], CL, CD, 100 * (r['CD'] / CD - 1), 100 * (c[1] / CD - 1), before['CM'], c[6], CM, c[3]))
