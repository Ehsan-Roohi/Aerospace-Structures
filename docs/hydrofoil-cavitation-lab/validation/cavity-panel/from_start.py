"""usage: from_start.py start_<name>.json   (written by startguess.cjs)
Reference solver started from the detachment points and length of a browser solution, all shifted by one percent, and, if
the file holds a starting shape, also from that shape with its thickness reduced by two percent. Writes from_<name>.json.
All of these are only starting values: the solver converges its own equations, detachment condition and sigma."""
import json, sys, time
import numpy as np
import cavpanel as cp
c = json.loads(open(sys.argv[1]).read().strip().splitlines()[-1]); t = int(c['naca'][2:]) / 100; w, al, t0 = cp.naca4(t), np.radians(c['alpha']), time.time()
hn = lambda h: min(h, h / .01578 * 1.1019 * t * t); q = c['solutions'][0]; G = c.get('guess'); G = G and {k: .98 * np.array(v) if k in ('du', 'dl', 'h') else np.array(v) if isinstance(v, list) else v for k, v in G.items()}; off = float(sys.argv[2]) if len(sys.argv) > 2 else 1.01
try:
    if q['regime'] == 'partial':
        l, sg, sD = q['length'], c['sigma'], c['sD'] * off if G else w.s_upper(q['xu'] * off)
        run = lambda l, sD, g: cp.solve_partial(w, al, w.s_upper(l), sD, guess=g, m=1.0, sigma0=sg, hD=.0003, hN=hn(.0015), hrel=.021, hE=min(.004, .015 * l), hc=min(.015, .08 * l))
        l0 = l * off; p = run(l0, sD, G); f0 = p.qc ** 2 - 1 - sg; l1 = l0 * 1.01
        for _ in range(10):
            p = run(l1, p.sD, cp.partial_guess(p)); f1 = p.qc ** 2 - 1 - sg
            if abs(f1) < 2e-6: break
            l0, f0, l1 = l1, f1, l1 - f1 * (l1 - l0) / (f1 - f0)
    else:
        two = q['regime'] == 'both'
        p = cp.solve_supercavity(w, al, c['sDu'] * off if G else w.s_upper(q['xu'] * off), (c['sDl'] * (2 - off) if G else -w.s_upper(q['xl'] * (2 - off))) if two else None, length=(c['contour'] if G else q['length']) * off, sigma=c['sigma'], two_sided=two, guess=G, m=1.0, hN=hn(.003), hrel=.03)
    r = cp.report(p); r['regime'] = {'partial': 'partial', 'upper': 'super, upper', 'both': 'super, both'}[q['regime']]
    json.dump(dict(naca=c['naca'], alpha=c['alpha'], sigma=c['sigma'], solutions=[r]), open(sys.argv[1].replace('start_', 'from_'), 'w'), indent=1)
    print('%s %g deg sigma %.6f %-8s browser l %.4f CL %.5f CD %.5f | python l %.4f CL %.5f CD %.5f sigma %.6f margins %+.1e %+.1e  %.0f s' % (c['naca'], c['alpha'], c['sigma'], q['regime'], q['length'], q['CL'], q['CD'], r['length'], r['CL'], r['CD'], r['sigma'], r['min_margin_upper'], r['min_margin_lower'], time.time() - t0))
except Exception as e: print(c['naca'], c['alpha'], 'FAILED', repr(e)[:200])
