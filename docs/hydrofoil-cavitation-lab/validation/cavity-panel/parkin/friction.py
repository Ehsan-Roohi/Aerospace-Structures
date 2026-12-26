"""Laminar friction on the wetted face of Parkin's sections, estimated after the solution from the calculated wall speed (Thwaites'
method).  The flow is not changed and nothing is fitted.  Reads stored states (freecav.py and parkin.py with save= or keep=) and
writes results/friction_states.json: the friction force for a Reynolds number of 1, in units of the dynamic pressure and the chord;
divide it by the square root of the Reynolds number.
usage: friction.py <state files or folders>"""
import glob, json, os, re, sys
import numpy as np


def layer(P, u):
    """Friction force on a wall P (nodes in the direction of the flow) with the speed u >= 0; the layer starts at the first node, a
    stagnation point if u[0] = 0, otherwise with no thickness."""
    d = np.diff(P, axis=0); h = np.hypot(d[:, 0], d[:, 1]); um = .5 * (u[1:] + u[:-1]); du = np.diff(u)
    flat = np.abs(du) < 1e-12; I = np.r_[0., np.cumsum(np.where(flat, h * um ** 5, h * (u[1:] ** 6 - u[:-1] ** 6) / (6 * np.where(flat, 1, du))))]
    t2 = np.r_[.075 * h[0] / u[1] if u[0] == 0 else 0., .45 * I[1:] / u[1:] ** 6]                 # momentum thickness squared, times Re
    m = .5 * (t2[1:] + t2[:-1]); f = np.ones(len(h))
    if u[0] > 0: f[0] = 2 ** .5                                                             # 1/sqrt(x) over the first cell
    lam = np.clip(m * du / h, -.09, .25); tau = 2 * um * (lam + .09) ** .62 / np.sqrt(m) * f       # shear in units of the dynamic pressure
    return (tau[:, None] * d).sum(0)


def part(P, g):
    """One wetted stretch: from the stagnation point to both ends, or from the end where the flow arrives to the other."""
    z = np.flatnonzero(g[:-1] * g[1:] <= 0)
    if not len(z): return layer(P, g) if g[0] > 0 else layer(P[::-1], -g[::-1])
    i = int(z[0]); f = g[i] / (g[i] - g[i + 1]); O = P[i] + f * (P[i + 1] - P[i]); out = np.zeros(2)
    for Q, u in ((np.vstack([O, P[i + 1:]]), np.r_[0., g[i + 1:]]), (np.vstack([O, P[:i + 1][::-1]]), np.r_[0., -g[:i + 1][::-1]])):
        if len(Q) > 2 and u[1] <= 1e-9: Q, u = np.delete(Q, 1, 0), np.delete(u, 1)
        if len(Q) > 1 and np.all(u[1:] > 0): out += layer(Q, u)
    return out


def force(z):
    X, g, al = z['X'], z['gam'], float(z['alpha']); iDu, iDl = int(z['iDu']), int(z['iDl'])
    parts = [(iDu, int(z['iE'])), (int(z['iD']), iDl)] if 'iE' in z else [(iDu, iDl)]
    F = sum(part(X[a:b + 1], g[a:b + 1]) for a, b in parts); return float(F[1] * np.cos(al) - F[0] * np.sin(al)), float(F[0] * np.cos(al) + F[1] * np.sin(al))


def main():
    x = np.linspace(0, 1, 401) ** 2; F = layer(np.c_[x, 0 * x], np.ones(401)); print('plate at zero incidence: %.4f, Blasius 1.328' % F[0])
    out = {}
    for f in [g for a in sys.argv[1:] for g in (sorted(glob.glob(a + '/*.npz')) if os.path.isdir(a) else [a])]:
        z = np.load(f); L, D = force(z); mirrored = 'state_' in f and float(z['alpha']) < 0; name = os.path.basename(f)[:-4]
        out[name] = dict(sigma=float(z['qc'] ** 2 - 1), CLf=-L if mirrored else L, CDf=D)
    json.dump(out, open('results/friction_states.json', 'w'), indent=0); print(len(out), 'states')


if __name__ == '__main__':
    main()
