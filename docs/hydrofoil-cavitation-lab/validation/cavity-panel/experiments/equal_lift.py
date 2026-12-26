"""Partial cavities against the measurements, at the geometric incidence and at the incidence whose calculated lift
equals the measured lift.  usage: equal_lift.py <folder of the sweeps> <kermeen data> <mit values> <output.json>
Nothing is fitted: the measured lift and the measured length go in, the cavitation number comes out."""
import glob, json, sys
import numpy as np
D = sys.argv[1]; K, M = json.load(open(sys.argv[2])), json.load(open(sys.argv[3])); out = dict(mit={}, kermeen={}, curves={})


def branch(section, H):
    """incidence -> (length, sigma, CL) of the accepted solutions"""
    b = {}
    for f in glob.glob('%s/sweep_%s_a*_partial_H%g_lam0.15_A0.6_m1.json' % (D, section, H)):
        d = json.load(open(f)); r = [q for q in d['rows'] if q['ok']]
        if len(r) >= 9: b[d['alpha']] = tuple(np.array([q[k] for q in r]) for k in ('length', 'sigma', 'CL')) + (d['wetted']['CL'],)
    return dict(sorted(b.items()))


def on(b, a, l):
    """sigma and CL at length l and incidence a: linear in the length (stations .05 to .1 apart, sigma as a function of
    ln l), then linear in the incidence (0.5 to 1 degree apart)"""
    A = list(b)
    if not A[0] <= a <= A[-1]: return np.nan, np.nan
    v = [[np.interp(np.log(l), np.log(b[k][0]), b[k][i]) if b[k][0][0] <= l + .012 and l <= b[k][0][-1] else np.nan for k in A] for i in (1, 2)]
    return np.interp(a, A, v[0]), np.interp(a, A, v[1])


def matched(b, l, CL):
    f = lambda a: on(b, a, l)[1] - CL
    A = [a for a in b if np.isfinite(f(a))]                    # incidences whose branch reaches this length
    up = next((i for i in range(1, len(A)) if f(A[i - 1]) < 0 <= f(A[i])), None)
    if up is None: return np.nan, np.nan
    lo, hi = A[up - 1], A[up]
    for _ in range(50):
        c = .5 * (lo + hi); lo, hi = (c, hi) if f(c) < 0 else (lo, c)
    return .5 * (lo + hi), on(b, .5 * (lo + hi), l)[0]


num = lambda v: None if not np.isfinite(v) else round(float(v), 4)
for H in (5, 0):
    b = branch('mit', H); print('plano-convex section, H %g, incidences %s' % (H, list(b))); out['curves']['mit_H%g' % H] = {str(a): [v.tolist() for v in q[:3]] for a, q in b.items()}
    for a in ('2', '4', '6', '8', '10'):
        S = M['angles'][a]; lift = M['lift'].get(a, []); rows = []
        for p in S['vapour']:
            q = min(S['cavity'], key=lambda q: abs(q['l'] - p['l']), default=None); q = q if q and abs(q['l'] - p['l']) < .006 else None   # same test point, sigma from the measured cavity pressure
            c = min(lift, key=lambda q: abs(q['l'] - p['l']), default=None); c = c if c and abs(c['l'] - p['l']) < .008 else None
            CL = c and c['CL_over_2pi_alpha'] * 2 * np.pi * np.radians(float(a)); s, cl = on(b, float(a), p['l']); ae, se = matched(b, p['l'], CL) if CL else (np.nan, np.nan)
            rows.append(dict(l=num(p['l']), sigma_vapour=num(p['sigma']), sigma_cavity=q and num(q['sigma']), CL=CL and num(CL), sigma_calc=num(s), CL_calc=num(cl), alpha_equal_lift=num(ae), sigma_equal_lift=num(se)))
        for q in S['cavity']:
            if min(abs(q['l'] - p['l']) for p in S['vapour']) >= .006:
                s, cl = on(b, float(a), q['l']); rows.append(dict(l=num(q['l']), sigma_vapour=None, sigma_cavity=num(q['sigma']), CL=None, sigma_calc=num(s), CL_calc=num(cl), alpha_equal_lift=None, sigma_equal_lift=None))
        out['mit']['%s_H%g' % (a, H)] = rows
        for name, key in (('geometric incidence', 'sigma_calc'), ('equal lift', 'sigma_equal_lift')):
            for ref in ('sigma_cavity', 'sigma_vapour'):
                r = [q[key] / q[ref] for q in rows if q[key] and q[ref]]
                if r: print('  alpha %-2s %-20s calculated/measured sigma (%s): n %2d mean %.3f range %.3f .. %.3f%s' % (a, name, ref[6:], len(r), np.mean(r), min(r), max(r), '  incidence %.2f .. %.2f' % (min(q['alpha_equal_lift'] for q in rows if q['alpha_equal_lift']), max(q['alpha_equal_lift'] for q in rows if q['alpha_equal_lift'])) if key == 'sigma_equal_lift' else ''))
        r = [q['CL'] / q['CL_calc'] for q in rows if q['CL'] and q['CL_calc']]
        if r: print('  alpha %-2s measured/calculated lift: %.3f (%.3f .. %.3f)' % (a, np.mean(r), min(r), max(r)))
for H in (14 / 3, 0):
    b = branch('4412', H); print('NACA 4412, H %.2f, incidences %s' % (H, list(b))); rows = []; out['curves']['4412_H%.3g' % H] = {str(a): [v.tolist() for v in q[:3]] for a, q in b.items()}
    for p in K['cavity_length']['points']:
        a, l = p['alpha'], p['l_over_c']; s, cl = on(b, a, l); r = np.array(sorted(K['runs'][str(a)])) if str(a) in K['runs'] else None
        CL = float(np.interp(p['sigma'], *np.array([[q[0], q[1]] for q in r if q[1] is not None], float).T)) if r is not None else None
        wet = next(q[1] for q in K['wetted_table_ia_31.5fps']['rows'] if q[0] == a); ai = list(b); aw = float(np.interp(wet, [b[k][3] for k in ai], ai)); sw = on(b, aw, l)[0]; ae, se = matched(b, l, CL) if CL else (np.nan, np.nan)
        rows.append(dict(alpha=a, l=l, sigma=p['sigma'], CL=CL, sigma_calc=num(s), CL_calc=num(cl), alpha_equal_wetted_lift=num(aw), sigma_equal_wetted_lift=num(sw), alpha_equal_lift=num(ae), sigma_equal_lift=num(se)))
        print('  ', json.dumps(rows[-1]))
    out['kermeen']['H%.3g' % H] = rows
json.dump(out, open(sys.argv[4], 'w'), indent=1)
