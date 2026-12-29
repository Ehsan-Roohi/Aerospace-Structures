"""Comparison of the calculated branches with the measurements.  usage: compare_exp.py <dir with sweep_*.json> <kermeen|lengths|mit>
Only converged points that pass the strict checks are used; between two of them linear interpolation in sigma, for the
length of the cavity between the logarithms."""
import glob, json, sys
import numpy as np
D, what = sys.argv[1], sys.argv[2]; here = sys.argv[3] if len(sys.argv) > 3 else '.'


def load(section, a, kind, H, m=1, tags=('',)):
    rows = []; wet = None; bad = 0
    for t in tags:
        for f in glob.glob('%s/sweep_%s_a%g_%s_H%g_round_m%g%s.json' % (D, section.replace(':', '_'), a, kind, H, m, t)):
            d = json.load(open(f)); wet = d['wetted']; rows += [r for r in d['rows'] if r['ok']]; bad += sum(not r['ok'] for r in d['rows'])
    seen = {}
    for r in sorted(rows, key=lambda r: r['l']): seen[r['l']] = r
    return list(seen.values()), wet, bad


def at(rows, s, key):
    """value on the branch at cavitation number s (first crossing from the longest cavity)"""
    for a, b in zip(rows[:-1], rows[1:]):
        if min(a['sigma'], b['sigma']) <= s <= max(a['sigma'], b['sigma']):
            if key == 'length': t = np.log(s / a['sigma']) / np.log(b['sigma'] / a['sigma']); return float(a[key] ** (1 - t) * b[key] ** t)
            t = (s - a['sigma']) / (b['sigma'] - a['sigma']); return (1 - t) * a[key] + t * b[key]
    return None


def full(a, H, **kw):
    """Full-cavity branch at the geometric angle a (deg): accepted solutions, one- and two-sided; lower-side
    cavities come from the mirrored section and are turned back (CL and CM change sign)."""
    kw = dict(kw); out = []
    up = kw.pop('tags', ('up', 'down'))
    two, _, _ = load('4412', a, 'two', H, tags=up, **kw); one, _, _ = load('4412', a, 'one', H, **kw)
    mir, _, _ = load('-4412', -a, 'two', H, tags=up, **kw)
    for r in mir: r['CL'], r['CM'] = -r['CL'], -r['CM']; r['mirror'] = True
    return one, two or mir


f3 = lambda v: '   -  ' if v is None else '%6.3f' % v
f4 = lambda v: '   -   ' if v is None else '%7.4f' % v
if what == 'kermeen':
    K = json.load(open(here + '/kermeen1956/table_ic.json')); out = {}; HH = 14 / 3
    for key in ('-8', '-6', '-4', '-3', '-2', '-1', '0', '10', '12'):
        a = float(key); pts = sorted(K['runs'][key], key=lambda r: -r[0]); rows = []
        B = {h: full(a, h) for h in (0, HH)}
        for h, (one, two) in B.items():
            print('alpha %g H %.3f: one-sided sigma %s   two-sided sigma %s' % (a, h, '%.3f..%.3f (%d)' % (one[-1]['sigma'], one[0]['sigma'], len(one)) if one else 'none', '%.3f..%.3f (%d)' % (two[-1]['sigma'], two[0]['sigma'], len(two)) if two else 'none'))
        print('     Kv   | measured CL CD CM       | free, sigma=Kv          | walls, sigma=Kv         | walls, sigma=Kv-.015    | walls, sigma=Kv-.021')
        for k, cl, cd, cm in pts:
            if k > 1.2: continue
            line = [k, cl, cd, cm]; txt = '%8.3f | %s %s %s ' % (k, f3(cl), f4(cd), f3(cm))
            for h, s in ((0, k), (HH, k), (HH, k - .015), (HH, k - .021)):
                v = None
                for branch in B[h]:
                    if branch and at(branch, s, 'CL') is not None: v = [at(branch, s, q) for q in ('CL', 'CD', 'CM', 'length')]
                line.append(v); txt += '| %s %s %s ' % tuple((f3, f4, f3)[i](v[i] if v else None) for i in range(3))
            print(txt); rows.append(line)
        out[key] = rows
    json.dump(out, open(D + '/../compare_kermeen.json', 'w'), indent=1)
if what == 'lengths':
    for a in (4, 8, 10, 12, 4.471, 5.593, 1.807, 0, -1.16):
        for h in (0, 14 / 3):
            r, w, bad = load('4412', a, 'partial', h)
            print('4412 alpha %g H %.2f wetted CL %.3f; l: sigma (constant-pressure end) CL CD   rejected %d' % (a, h, w['CL'] if w else np.nan, bad)); print('   ' + '  '.join('%.2f: %.3f (%.3f) %.3f %.3f' % (q['l'], q['sigma'], q.get('x_constant_pressure_end', np.nan), q['CL'], q['CD']) for q in r))
    for a in (4, 6, 8):
        for h in (0, 14 / 3):
            r, w, bad = load('-4412', a, 'partial', h); print('mirror 4412 alpha %g H %.2f wetted CL %.3f rejected %d' % (a, h, w['CL'] if w else np.nan, bad)); print('   ' + '  '.join('%.2f: %.3f CL %.3f CD %.3f' % (q['l'], q['sigma'], q['CL'], q['CD']) for q in r))
if what == 'mit':
    M = json.load(open(here + '/mit1977/values.json')); out = {}
    for a in ('2', '4', '6', '8', '10'):
        for h in (0, 5):
            for m in (1, 2):
                r, w, bad = load('mit', float(a), 'partial', h, m=m)
                if not r: print('no branch', a, h, m); continue
                l, s = np.array([q['l'] for q in r]), np.array([q['sigma'] for q in r]); lT = l - [q['zone'] for q in r]
                res = {}
                for kind in ('cavity', 'vapour'):
                    res[kind] = [(p['l'], p['sigma'], float(np.interp(p['l'], l, s, left=np.nan, right=np.nan)), float(np.interp(p['l'], lT, s, left=np.nan, right=np.nan))) for p in M['angles'][a][kind]]
                out['%s_H%g_m%d' % (a, h, m)] = dict(l=l.tolist(), sigma=s.tolist(), CL=[q['CL'] for q in r], CLwet=w['CL'], points=res)
                txt = '  '.join('%s: ratio xE %.3f (%.3f..%.3f) xT %.3f' % (k, np.nanmean([q[2] / q[1] for q in v]), np.nanmin([q[2] / q[1] for q in v]), np.nanmax([q[2] / q[1] for q in v]), np.nanmean([q[3] / q[1] for q in v])) for k, v in res.items() if v and np.isfinite([q[2] for q in v]).any())
                print('alpha %-2s H %g mesh %d n %2d rejected %d wetted CL %.3f  sigma(calc)/sigma(meas) at the measured length  %s' % (a, h, m, len(r), bad, w['CL'], txt))
    json.dump(out, open(D + '/../compare_mit.json', 'w'), indent=1)
