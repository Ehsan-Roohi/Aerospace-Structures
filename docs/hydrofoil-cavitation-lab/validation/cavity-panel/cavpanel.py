"""cavpanel - 2-D panel method for wetted, partially cavitating and supercavitating sections.

Linear-strength vortex panels with the stream-function boundary condition (the family of
Drela 1989 and of Uhlman 1987/1989).  The closed contour is the wetted wall plus the cavity
surface.  Flow tangency on wall and cavity, constant cavity speed, continuous velocity at the
detachment points, cavity closure and the trailing-edge condition are ONE square nonlinear
system solved by Newton's method.  Unknowns are the wall speeds, the cavity shape, the cavity
speed qc = sqrt(1+sigma), the stream constant and (partial cavity only) the recovery amplitude.

Conventions: chord 1, free-stream speed 1 at angle alpha to the chord.  The contour is
traversed counter-clockwise (rear -> upper side -> nose -> lower side -> rear) and gamma is
the fluid speed along that direction, so gamma = -q on the upper and +q on the lower side.
"""
import numpy as np

TWOPI = 2.0 * np.pi


# ----------------------------------------------------------------------------- kernel
def _atan2(y, x):
    """atan2 that also carries a complex step."""
    r = np.arctan2(np.real(y), np.real(x))
    if np.iscomplexobj(y) or np.iscomplexobj(x):
        den = np.real(x) ** 2 + np.real(y) ** 2
        return r + 1j * (np.real(x) * np.imag(y) - np.real(y) * np.imag(x)) / den
    return r


def _weights(px, py, ax, ay, bx, by, atA, atB):
    """(1/2pi) * integrals of ln r against the two hat functions of a panel a->b.

    atA/atB flag field points that coincide with an end point; there only the panel length
    matters (the field point moves with that node)."""
    dx, dy = bx - ax, by - ay
    L = np.sqrt(dx * dx + dy * dy)
    tx, ty = dx / L, dy / L
    rx, ry = px - ax, py - ay
    xi = rx * tx + ry * ty
    eta = -rx * ty + ry * tx
    ra2 = rx * rx + ry * ry
    rb2 = (px - bx) ** 2 + (py - by) ** 2
    hit = atA | atB
    ra2 = np.where(hit, 1.0, ra2)
    rb2 = np.where(hit, 1.0, rb2)
    la, lb = 0.5 * np.log(ra2), 0.5 * np.log(rb2)
    beta = _atan2(np.where(hit, 0.0, eta * L), np.where(hit, 1.0, ra2 - xi * L))
    I0 = (L - xi) * lb + xi * la - L + eta * beta
    I1 = 0.5 * (rb2 * lb - ra2 * la) - 0.25 * (rb2 - ra2) + xi * I0
    w1 = I1 / L
    w0 = I0 - w1
    lnL = np.log(L)
    near, far = 0.5 * L * lnL - 0.75 * L, 0.5 * L * lnL - 0.25 * L
    w0 = np.where(atA, near, np.where(atB, far, w0))
    w1 = np.where(atA, far, np.where(atB, near, w1))
    return w0 / TWOPI, w1 / TWOPI


def _pairs(P, X):
    a, b = X[:-1], X[1:]
    p = P[:, None, :]
    atA = np.all(np.abs(p - a[None]) < 1e-14, axis=2)
    atB = np.all(np.abs(p - b[None]) < 1e-14, axis=2)
    return a, b, atA, atB


def influence(X, P=None):
    """C with psi(P_i) = psi_inf(P_i) + sum_j C_ij gamma_j (gamma at the nodes X)."""
    P = X if P is None else P
    a, b, atA, atB = _pairs(P, X)
    w0, w1 = _weights(P[:, 0:1], P[:, 1:2], a[:, 0], a[:, 1], b[:, 0], b[:, 1], atA, atB)
    C = np.zeros((len(P), len(X)))
    C[:, :-1] -= w0
    C[:, 1:] -= w1
    return C


def shape_derivative(X, gam):
    """D[i,k,:] = d psi_i / d X_k, exact (complex step); psi_i is taken AT node i."""
    n = len(X)
    a, b, atA, atB = _pairs(X, X)
    g0, g1 = gam[:-1], gam[1:]
    px, py = X[:, 0:1], X[:, 1:2]
    h = 1e-30
    D = np.zeros((n, n, 2))
    hit = atA | atB
    tot = np.zeros((n, 2))
    for c in (0, 1):
        for end in (0, 1):
            aa = [a[:, 0].astype(complex), a[:, 1].astype(complex)]
            bb = [b[:, 0].astype(complex), b[:, 1].astype(complex)]
            (aa if end == 0 else bb)[c] = (aa if end == 0 else bb)[c] + 1j * h
            w0, w1 = _weights(px, py, aa[0], aa[1], bb[0], bb[1], atA, atB)
            d = -(np.imag(w0) * g0 + np.imag(w1) * g1) / h
            if end == 0:
                D[:, :-1, c] += d
            else:
                D[:, 1:, c] += d
            tot[:, c] += np.sum(np.where(hit, 0.0, d), axis=1)
    i = np.arange(n)
    D[i, i, :] -= tot
    return D


def velocity(P, X, gam, alpha):
    """Fluid velocity at field points that are not on the contour."""
    P = np.atleast_2d(P)
    a, b, atA, atB = _pairs(P, X)
    g0, g1 = gam[:-1], gam[1:]
    h = 1e-30
    out = np.empty((len(P), 2))
    grad = []
    for c in (0, 1):
        p = [P[:, 0:1].astype(complex), P[:, 1:2].astype(complex)]
        p[c] = p[c] + 1j * h
        w0, w1 = _weights(p[0], p[1], a[:, 0], a[:, 1], b[:, 0], b[:, 1], atA, atB)
        grad.append(-np.sum(np.imag(w0) * g0 + np.imag(w1) * g1, axis=1) / h)
    out[:, 0] = np.cos(alpha) + grad[1]
    out[:, 1] = np.sin(alpha) - grad[0]
    return out


# ----------------------------------------------------------------------------- walls
class Wall:
    """Smooth wall given by a dense parametric curve; s = arclength from the nose,
    positive on the upper side, negative on the lower side."""

    def __init__(self, xu, yu, xl, yl, name=''):
        from scipy.interpolate import CubicSpline
        self.name = name
        x = np.r_[xl[::-1][:-1], xu]
        y = np.r_[yl[::-1][:-1], yu]
        k = len(xl) - 1
        # two passes: spline on chord length, then on accurate arclength
        t = np.r_[0.0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))]
        gx, gw = np.polynomial.legendre.leggauss(6)
        for _ in range(2):
            sx, sy = CubicSpline(t, x), CubicSpline(t, y)
            mid, half = 0.5 * (t[1:] + t[:-1]), 0.5 * np.diff(t)
            q = mid[:, None] + half[:, None] * gx[None]
            ds = half * np.sum(gw * np.hypot(sx(q, 1), sy(q, 1)), axis=1)
            t = np.r_[0.0, np.cumsum(ds)]
        self.s0 = t[k]
        self.sx, self.sy = CubicSpline(t, x), CubicSpline(t, y)
        self.smin, self.smax = -t[k], t[-1] - t[k]
        self._sgrid = np.linspace(0.0, self.smax, 20001)
        self._xgrid = self.sx(self._sgrid + self.s0)

    def pos(self, s):
        s = np.asarray(s, float) + self.s0
        return np.stack([self.sx(s), self.sy(s)], axis=-1)

    def tangent(self, s):
        """Unit tangent in the direction of increasing s."""
        s = np.asarray(s, float) + self.s0
        t = np.stack([self.sx(s, 1), self.sy(s, 1)], axis=-1)
        return t / np.linalg.norm(t, axis=-1, keepdims=True)

    def normal(self, s):
        """Unit normal pointing into the fluid."""
        t = self.tangent(s)
        return np.stack([-t[..., 1], t[..., 0]], axis=-1)

    def curvature(self, s):
        s = np.asarray(s, float) + self.s0
        x1, y1, x2, y2 = self.sx(s, 1), self.sy(s, 1), self.sx(s, 2), self.sy(s, 2)
        return -(x1 * y2 - y1 * x2) / (x1 * x1 + y1 * y1) ** 1.5

    def s_upper(self, x):
        """Arclength of the upper-side point at abscissa x (monotone part)."""
        return float(np.interp(x, self._xgrid, self._sgrid))

    def y_upper(self, x):
        s = np.interp(x, self._xgrid, self._sgrid)
        return self.pos(s)[..., 1]


def naca4(t=0.12, n=1200):
    """Symmetric NACA four-digit section with a closed trailing edge."""
    p = np.sin(0.5 * np.pi * np.linspace(0, 1, n + 1))   # x = p**2, smooth at the nose
    x = p * p
    y = 5 * t * (0.2969 * p - 0.1260 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4)
    y[-1] = 0.0
    return Wall(x, y, x, -y, 'NACA00%02d' % round(100 * t))


def naca16(t=0.06, n=1200):
    """NACA 16-0xx thickness form; its small trailing-edge thickness is removed linearly."""
    p = np.sin(0.5 * np.pi * np.linspace(0, 1, n + 1))
    x = p * p
    f = 0.989665 * p - 0.239250 * x - 0.041000 * x ** 2 - 0.559400 * x ** 3
    z = 1 - x
    r = 0.01 + 2.325 * z - 3.42 * z ** 2 + 1.46 * z ** 3
    y = t * (np.where(x <= 0.5, f, r) - 0.01 * x)
    y[-1] = 0.0
    return Wall(x, y, x, -y, 'NACA16-0%02d' % round(100 * t))


def circle(n=1200):
    """Unit-diameter circle, nose at the origin (used for the classical bluff-body check)."""
    a = np.linspace(0, 0.9 * np.pi, n + 1)
    x, y = 0.5 * (1 - np.cos(a)), 0.5 * np.sin(a)
    return Wall(x, y, x, -y, 'circle')


# ----------------------------------------------------------------------------- meshes
def spaced(s0, s1, feats, hmax, growth, m):
    """Nodes from s0 to s1 with local size min(hmax, h_k + growth*|s-s_k|)/m."""
    lo, hi = min(s0, s1), max(s0, s1)
    s = [np.linspace(lo, hi, 4001)]
    for c, h in feats:                       # resolve the size function near every feature
        r = np.geomspace(max(h * 1e-3, 1e-9), hi - lo, 1500)
        s += [c + r, c - r]
    s = np.unique(np.clip(np.concatenate(s), lo, hi))
    h = np.full_like(s, hmax)
    for c, hk in feats:
        h = np.minimum(h, hk + growth * np.abs(s - c))
    I = np.r_[0.0, np.cumsum(0.5 * (1 / h[1:] + 1 / h[:-1]) * np.diff(s))]
    n = max(2, int(np.ceil(m * I[-1])))
    out = np.interp(np.linspace(0, I[-1], n + 1), I, s)
    out[0], out[-1] = lo, hi
    return out if s1 > s0 else out[::-1]


# ----------------------------------------------------------------------------- fully wetted
def solve_wetted(X, alpha):
    """Closed section, first and last node both at the sharp trailing edge."""
    n = len(X)
    C = influence(X)
    psi = X[:, 1] * np.cos(alpha) - X[:, 0] * np.sin(alpha)
    A = np.zeros((n + 1, n + 1))
    b = np.zeros(n + 1)
    A[:n - 1, :n] = C[:n - 1]
    A[:n - 1, n] = -1.0
    b[:n - 1] = -psi[:n - 1]
    A[n - 1, 0] = A[n - 1, n - 1] = 1.0                       # Kutta
    A[n, [0, 1, 2]] = 1, -2, 1                                # regular mean speed at the TE
    A[n, [n - 1, n - 2, n - 3]] = -1, 2, -1
    z = np.linalg.solve(A, b)
    return z[:n], z[n]


def section_forces(X, cpv, alpha):
    """Force coefficients from a nodal pressure-like quantity on an open polyline whose
    fluid side is on the right-hand side of the traversal direction."""
    d = np.diff(X, axis=0)
    n = np.stack([d[:, 1], -d[:, 0]], axis=1)                 # outward (into the fluid) * ds
    f = -np.sum(0.5 * (cpv[1:] + cpv[:-1])[:, None] * n, axis=0)
    ca, sa = np.cos(alpha), np.sin(alpha)
    return dict(CL=float(-f[0] * sa + f[1] * ca), CD=float(f[0] * ca + f[1] * sa),
                Cx=float(f[0]), Cy=float(f[1]))


# ----------------------------------------------------------------------------- Newton core
class CavityProblem:
    """Contour with fixed wall nodes, movable cavity nodes and prescribed-speed law.

    X         (n+1,2) node positions (first and last node coincide)
    wet       indices with unknown gamma
    law       dict index -> (G0, G1): gamma = qc*(G0 + A*G1) at cavity and detachment nodes
    move      list of (tuple of node indices, direction (2,)) - one unknown displacement each
    amp_free  True when the recovery amplitude A is an unknown (partial cavity)
    te_wet    True when the coincident first/last node is a wetted trailing edge
    """

    def __init__(self, X, alpha, wet, law, move, amp_free, te_wet, A=0.5, qc=1.2):
        self.X = np.array(X, float)
        self.alpha = float(alpha)
        self.wet = np.asarray(wet, int)
        idx = np.array(sorted(law), int)
        self.li = idx
        self.G0 = np.array([law[i][0] for i in idx], float)
        self.G1 = np.array([law[i][1] for i in idx], float)
        self.move = move
        self.amp_free, self.te_wet = amp_free, te_wet
        self.A, self.qc, self.psi0 = float(A), float(qc), 0.0
        self.gam = np.zeros(len(self.X))
        self.history = []

    # -- helpers
    def _law(self):
        self.gam[self.li] = self.qc * (self.G0 + self.A * self.G1)

    def init_gamma(self):
        """Wall speeds that best satisfy tangency for the starting shape."""
        self._law()
        C = influence(self.X)
        n = len(self.X) - 1
        psi = self._psi_inf()
        A = np.c_[C[:n][:, self.wet], -np.ones(n)]
        b = -(psi[:n] + C[:n][:, self.li] @ self.gam[self.li])
        if self.te_wet:
            k = np.zeros((1, A.shape[1]))
            w = list(self.wet)
            k[0, w.index(0)] = k[0, w.index(n)] = 1
            A, b = np.vstack([A, k]), np.r_[b, 0.0]
        z = np.linalg.lstsq(A, b, rcond=None)[0]
        self.gam[self.wet] = z[:-1]
        self.psi0 = z[-1]

    def _psi_inf(self):
        return self.X[:, 1] * np.cos(self.alpha) - self.X[:, 0] * np.sin(self.alpha)

    def residual(self):
        self._law()
        n = len(self.X) - 1
        r = (self._psi_inf() + influence(self.X) @ self.gam - self.psi0)[:n]
        if self.te_wet:
            g = self.gam
            r = np.r_[r, g[0] + g[n], (g[0] - 2 * g[1] + g[2]) - (g[n] - 2 * g[n - 1] + g[n - 2])]
        return r

    def jacobian(self):
        n = len(self.X) - 1
        C = influence(self.X)
        D = shape_derivative(self.X, self.gam)
        gx, gy = -np.sin(self.alpha), np.cos(self.alpha)
        nw, nm = len(self.wet), len(self.move)
        nun = nw + nm + 2 + (1 if self.amp_free else 0)
        J = np.zeros((n + (2 if self.te_wet else 0), nun))
        J[:n, :nw] = C[:n][:, self.wet]
        for k, (nodes, d) in enumerate(self.move):
            col = np.zeros(n + 1)
            for i in nodes:
                col += D[:, i, 0] * d[0] + D[:, i, 1] * d[1]
                col[i] += gx * d[0] + gy * d[1]
            J[:n, nw + k] = col[:n]
        g = self.G0 + self.A * self.G1
        J[:n, nw + nm] = C[:n][:, self.li] @ g                       # qc
        J[:n, nw + nm + 1] = -1.0                                    # psi0
        if self.amp_free:
            J[:n, nw + nm + 2] = C[:n][:, self.li] @ (self.qc * self.G1)
        if self.te_wet:
            w = {int(i): k for k, i in enumerate(self.wet)}
            J[n, w[0]] = J[n, w[n]] = 1.0
            for i, c in ((0, 1), (1, -2), (2, 1), (n, -1), (n - 1, 2), (n - 2, -1)):
                J[n + 1, w[i]] += c
        return J

    def step(self, dz, f):
        nw, nm = len(self.wet), len(self.move)
        self.gam[self.wet] += f * dz[:nw]
        for k, (nodes, d) in enumerate(self.move):
            for i in nodes:
                self.X[i] += f * dz[nw + k] * np.asarray(d)
        self.qc += f * dz[nw + nm]
        self.psi0 += f * dz[nw + nm + 1]
        if self.amp_free:
            self.A += f * dz[nw + nm + 2]

    def state(self):
        return (self.X.copy(), self.gam.copy(), self.qc, self.psi0, self.A)

    def restore(self, st):
        self.X, self.gam, self.qc, self.psi0, self.A = st[0].copy(), st[1].copy(), st[2], st[3], st[4]

    def solve(self, tol=1e-11, maxit=60, dmax=0.03, verbose=False):
        """Damped Newton; dmax limits the cavity displacement per iteration."""
        r = self.residual()
        res = float(np.max(np.abs(r)))
        self.history = [res]
        nw, nm = len(self.wet), len(self.move)
        for it in range(maxit):
            if res < tol:
                break
            if it >= 20 and res > 0.3 * min(self.history[:-8]):
                raise RuntimeError('Newton stopped making progress: residual %.3e' % res)
            dz = np.linalg.solve(self.jacobian(), -r)
            f, grow = 1.0, 1.5 if it < 8 else None             # late steps must lower the residual
            big = float(np.max(np.abs(dz[nw:nw + nm]))) if nm else 0.0
            if big > dmax:
                f = dmax / big
            if abs(dz[nw + nm]) * f > 0.1:
                f = 0.1 / abs(dz[nw + nm])
            st = self.state()
            norm0 = float(np.linalg.norm(r))
            for _ in range(12):
                self.step(dz, f)
                r = self.residual()
                if np.all(np.isfinite(r)) and np.linalg.norm(r) < (grow or 1 - 1e-3 * f) * norm0:
                    break
                self.restore(st)
                f *= 0.5
            else:
                raise RuntimeError('Newton line search failed at iteration %d' % it)
            res = float(np.max(np.abs(r)))
            self.history.append(res)
            if verbose:
                print('  it %2d  f %.3f  res %.3e  dy %.2e  qc %.6f  A %.4f' % (it, f, res, big, self.qc, self.A))
        self.converged = res < max(tol, 1e-9)
        if not self.converged:
            raise RuntimeError('Newton did not converge: residual %.3e' % res)
        return self


# ----------------------------------------------------------------------------- supercavity
def supercavity(wall, alpha, sDu, sDl, length, m=1.0, lam=0.15, amp=0.6, nu=1.0, guess=None,
                hD=0.0006, hN=0.003, hw=0.03, hc=0.06, hE=0.006, growth=0.12, sigma0=None,
                hrel=None, verbose=False, **kw):
    """Cavity that detaches at sDu (upper) and sDl (lower) and closes behind the section.

    Closure: from x = xT = length - lam*(length - xD) the surface speed falls linearly
    (nu = 1), q = qc*(1 - amp*xi**nu), and the cavity ends where the two surfaces meet.
    hrel limits the cell at a detachment point to that fraction of its distance from the nose.
    'length' is the end of the computational contour; when the surfaces meet earlier, the
    remainder is a zero-thickness tail whose two sheets cancel exactly, so the solution up to
    the meeting point is the solution of the problem without tail (see cavity_end)."""
    pu, pl = wall.pos(sDu), wall.pos(sDl)
    hu, hl = (min(hD, hrel * abs(sDu)), min(hD, hrel * abs(sDl))) if hrel else (hD, hD)
    sw = spaced(sDu, sDl, [(sDu, hu), (0.0, hN), (sDl, hl)], hw, growth, m)
    Lu, Ll = length - pu[0], length - pl[0]
    xT = length - lam * Lu
    # Both surfaces share their stations behind xc: where they coincide (zero-thickness tail),
    # unequal nodes would make the two polylines cross and Newton's method stall.
    x1 = max(1.0, pu[0], pl[0])
    xc = max(xT, x1 + 0.1 * (length - x1))
    aft = spaced(length, xc, [(length, hE), (xT, 4 * hE)], hc, growth, m)
    xu = np.r_[aft, spaced(xc, pu[0], [(pu[0], hu), (length, hE), (xT, 4 * hE)], hc, growth, m)[1:]]
    xl = np.r_[spaced(pl[0], xc, [(pl[0], hl), (length, hE), (xT, 4 * hE)], hc, growth, m)[:-1], aft[::-1]]
    f = lambda x: np.where(x > xT, (np.maximum(x - xT, 0) / (length - xT)) ** nu, 0.0)
    tu, tl = (xu - pu[0]) / Lu, (xl - pl[0]) / Ll
    if guess is not None:
        yE, qc = guess['yE'], guess['qc']
        yu = np.interp(tu, guess['tu'], guess['du']) + pu[1] + (yE - pu[1]) * tu
        yl = np.interp(tl, guess['tl'], guess['dl']) + pl[1] + (yE - pl[1]) * tl
    else:
        s0 = 0.5 if sigma0 is None else sigma0
        yE, qc = pl[1] + 0.6 * np.tan(alpha) * Ll, np.sqrt(1 + s0)
        T = 0.25 * s0 * length + 0.02
        yu = pu[1] + (yE - pu[1]) * tu + T * 2 * np.sqrt(np.maximum(tu * (1 - tu), 0)) * (1 - tu ** 6)
        yl = pl[1] + (yE - pl[1]) * tl - 0.15 * T * 4 * tl * (1 - tl)
    U, W, B = np.c_[xu, yu], wall.pos(sw), np.c_[xl, yl]
    U[0] = B[-1] = (length, yE)
    U[-1], B[0] = pu, pl
    X = np.vstack([U, W[1:-1], B])
    n = len(X) - 1
    iDu = len(U) - 1
    iDl = iDu + len(W) - 1
    law = {i: (-1.0, float(f(X[i, 0]))) for i in range(0, iDu + 1)}
    law.update({i: (1.0, -float(f(X[i, 0]))) for i in range(iDl, n + 1)})
    move = [((i,), (0.0, 1.0)) for i in range(1, iDu)] + [((i,), (0.0, 1.0)) for i in range(iDl + 1, n)]
    move.append(((0, n), (0.0, 1.0)))
    p = CavityProblem(X, alpha, np.arange(iDu + 1, iDl), law, move, False, False, A=amp, qc=qc)
    p.init_gamma()
    p.solve(verbose=verbose, **kw)
    p.kind, p.iDu, p.iDl, p.sw, p.wall = 'super', iDu, iDl, sw, wall
    p.length, p.lam, p.nu, p.sDu, p.sDl, p.xT = length, lam, nu, sDu, sDl, xT
    return p


def super_guess(p):
    """Shape of a converged supercavity in normalised form, to start a neighbouring case."""
    X, n = p.X, len(p.X) - 1
    U, B = X[:p.iDu + 1], X[p.iDl:]
    yE = X[0, 1]
    tu = (U[:, 0] - U[-1, 0]) / (U[0, 0] - U[-1, 0])
    tl = (B[:, 0] - B[0, 0]) / (B[-1, 0] - B[0, 0])
    du = U[:, 1] - (U[-1, 1] + (yE - U[-1, 1]) * tu)
    dl = B[:, 1] - (B[0, 1] + (yE - B[0, 1]) * tl)
    return dict(tu=tu[::-1], du=du[::-1], tl=tl, dl=dl, yE=yE, qc=p.qc)


# ----------------------------------------------------------------------------- partial cavity
def partial_cavity(wall, alpha, sD, sE, m=1.0, lam=0.15, nu=1.0, guess=None,
                   hD=0.0008, hN=0.004, hw=0.03, hc=0.015, hE=0.004, hT=0.004, growth=0.12,
                   sigma0=1.0, hrel=None, verbose=False, **kw):
    """Upper-side cavity from sD to the reattachment point sE; the recovery amplitude is an
    unknown, fixed by finite velocity at the reattachment point."""
    S, s1 = wall.smax, wall.smin
    hD = min(hD, hrel * abs(sD)) if hrel else hD
    sT = sE - lam * (sE - sD)
    aft = spaced(S, sE, [(S, hT), (sE, hE)], hw, growth, m)
    cav = spaced(sE, sD, [(sE, hE), (sD, hD), (0.0, hN), (sT, 2 * hE)], hc, growth, m)
    fore = spaced(sD, s1, [(sD, hD), (0.0, hN), (s1, hT)], hw, growth, m)
    f = lambda s: np.where(s > sT, (np.maximum(s - sT, 0) / (sE - sT)) ** nu, 0.0)
    nrm = wall.normal(cav[1:-1])
    t = (cav[1:-1] - sD) / (sE - sD)
    if guess is not None:
        h = np.interp(t, guess['t'], guess['h'])
        qc, A = guess['qc'], guess['A']
    else:
        h = 0.10 * (sE - sD) * 4 * t ** 1.2 * (1 - t) ** 1.5
        qc, A = np.sqrt(1 + sigma0), 0.35
    X = np.vstack([wall.pos(aft), wall.pos(cav[1:-1]) + h[:, None] * nrm, wall.pos(fore)])
    n = len(X) - 1
    iE = len(aft) - 1
    iD = iE + len(cav) - 1
    law = {i: (-1.0, float(f(s))) for i, s in zip(range(iE, iD + 1), cav)}
    move = [((i,), tuple(d)) for i, d in zip(range(iE + 1, iD), nrm)]
    wet = np.r_[np.arange(0, iE), np.arange(iD + 1, n + 1)]
    p = CavityProblem(X, alpha, wet, law, move, True, True, A=A, qc=qc)
    p.init_gamma()
    p.solve(verbose=verbose, **kw)
    p.kind, p.iE, p.iD, p.cav, p.fore, p.aft, p.wall = 'partial', iE, iD, cav, fore, aft, wall
    p.sD, p.sE, p.lam, p.nu, p.sT = sD, sE, lam, nu, sT
    p.h = np.r_[0.0, np.sum((X_free(p) - wall.pos(cav[1:-1])) * nrm, axis=1), 0.0]
    return p


def X_free(p):
    return p.X[p.iE + 1:p.iD]


def partial_guess(p):
    t = (p.cav - p.sD) / (p.sE - p.sD)
    return dict(t=t[::-1], h=p.h[::-1], qc=p.qc, A=p.A)


# ----------------------------------------------------------------------------- diagnostics
def cavity_end(X, iDu, iDl, thin=1e-4):
    """Abscissa where the upper and lower surfaces of a supercavity meet, smallest and largest thickness.
    Both surfaces are free streamlines with the same speed, so they meet in a cusp and the thickness
    falls like (x_end - x)**1.5. The end is the zero of this law through the second and third open
    station (thickness > thin); the first one is too close to the contact.  Between this point and the
    contour end E the two sheets coincide and carry equal and opposite strengths: a zero-thickness
    tail lying on the wake streamline."""
    up, lo = X[:iDu + 1][::-1], X[iDl:]
    x = np.unique(np.r_[up[:, 0], lo[:, 0]])
    x = x[x >= max(1.0, lo[0, 0])]
    th = np.interp(x, up[:, 0], up[:, 1]) - np.interp(x, lo[:, 0], lo[:, 1])
    k = np.where(th > thin)[0]
    if len(k) == 0 or k[-1] + 1 >= len(x):
        return float(x[-1]), float(np.min(th[:-1])), float(np.max(th))
    j, xe = k[-1], 0.5 * (x[k[-1]] + x[k[-1] + 1])
    if j >= 2 and th[j - 2] > th[j - 1] > thin:
        a, b = th[j - 1] ** (2 / 3), th[j - 2] ** (2 / 3)
        xe = min(max(x[j - 1] + (x[j - 1] - x[j - 2]) * a / (b - a), x[j]), x[j + 1])
    return float(xe), float(np.min(th[:-1])), float(np.max(th))


def trimmed(X, iDu, iDl, thin=1e-3):
    """Contour without the zero-thickness tail (for solid-body checks)."""
    up, lo = X[:iDu + 1], X[iDl:]
    tu = up[:, 1] - np.interp(up[:, 0], lo[:, 0], lo[:, 1])
    tl = np.interp(lo[:, 0], up[::-1, 0], up[::-1, 1]) - lo[:, 1]
    xe = cavity_end(X, iDu, iDl, thin)[0]
    ye = 0.5 * (np.interp(xe, up[::-1, 0], up[::-1, 1]) + np.interp(xe, lo[:, 0], lo[:, 1]))
    keep = lambda P: P[:, 0] < xe - 0.25 * max(1e-3, abs(P[1, 0] - P[0, 0]) if len(P) > 1 else 1e-3)
    ku, kl = np.where(keep(up))[0], np.where(keep(lo))[0]
    E = np.array([[xe, ye]])
    Y = np.vstack([E, up[ku], X[iDu + 1:iDl], lo[kl], E])
    idx = np.r_[-1, ku, np.arange(iDu + 1, iDl), iDl + kl, -1]
    return Y, idx


def detachment_coefficient(p, side='upper', window=0.15):
    """Coefficient a1 of ln(q/qc) = a1*r**0.5 + a3*r**1.5 + a5*r**2.5 on the wall upstream of the
    detachment point (local expansion of a free streamline; only half-integer powers appear on
    the wall side).  a1 > 0: pressure below cavity pressure ahead of the cavity (point too far
    aft); a1 < 0: the cavity would cut the wall; a1 = 0: smooth (Brillouin-Villat) detachment.
    The fit uses the wall within 'window' times the distance from the nose, at most 0.03 chord."""
    if p.kind == 'super' and side == 'upper':
        r, i = p.sDu - p.sw[1:-1], np.arange(p.iDu + 1, p.iDl)
        R = min(window * abs(p.sDu), 0.03)
    elif p.kind == 'super':
        r, i = (p.sw[1:-1] - p.sDl)[::-1], np.arange(p.iDl - 1, p.iDu, -1)
        R = min(window * abs(p.sDl), 0.03)
    else:
        r, i = p.sD - p.fore[1:-1], np.arange(p.iD + 1, len(p.X) - 1)
        R = min(window * abs(p.sD), 0.03)
    k = max(6, int(np.searchsorted(r, R)))
    r, i = r[:k], i[:k]
    y = np.log(np.abs(p.gam[i]) / p.qc)
    B = np.stack([(r / r[-1]) ** e for e in (0.5, 1.5, 2.5)], axis=1)
    return float(np.linalg.lstsq(B, y, rcond=None)[0][0] / np.sqrt(r[-1]))


def report(p):
    """Loads, extents and field checks of a converged solution."""
    X, g, al = p.X, p.gam, p.alpha
    n = len(X) - 1
    sigma = p.qc ** 2 - 1
    cp = 1 - g ** 2
    out = dict(kind=p.kind, sigma=float(sigma), qc=float(p.qc), A=float(p.A), nodes=n,
               residual=float(p.history[-1]), iterations=len(p.history) - 1)
    d = np.diff(X, axis=0)
    ds = np.hypot(d[:, 0], d[:, 1])
    out['Gamma'] = float(-np.sum(0.5 * (g[1:] + g[:-1]) * ds))          # positive = lift up
    # whole closed contour: drag must vanish and lift must equal 2*Gamma
    allc = section_forces(X, cp + sigma, al)
    out['closed_CD'], out['closed_CL_minus_2Gamma'] = allc['CD'], allc['CL'] - 2 * out['Gamma']
    if p.kind == 'super':
        w = np.arange(p.iDu, p.iDl + 1)
        out.update(section_forces(X[w], (cp + sigma)[w], al))
        out['xD_upper'], out['xD_lower'] = float(X[p.iDu, 0]), float(X[p.iDl, 0])
        out['contour_end'], out['yE'] = float(p.length), float(X[0, 1])
        out['length'], out['min_wake_thickness'], out['max_cavity_thickness'] = cavity_end(X, p.iDu, p.iDl)
        out['x_constant_pressure_end'] = float(p.xT)
        xe, x0 = out['length'], X[p.iDu, 0]                   # closure parameters without the tail
        out['effective_lam'] = float((xe - p.xT) / (xe - x0))
        out['effective_amp'] = float(p.A * (xe - p.xT) / (p.length - p.xT))
        xs = np.linspace(X[p.iDu, 0], min(1.0, p.length), 400)
        yc = np.interp(xs, X[:p.iDu + 1, 0][::-1], X[:p.iDu + 1, 1][::-1])
        if p.wall.name != 'circle':
            out['min_clearance_upper'] = float(np.min((yc - p.wall.y_upper(xs))[1:]))
            if X[p.iDl, 0] < 0.999:
                xs = np.linspace(X[p.iDl, 0], min(1.0, p.length), 400)
                yl = np.interp(xs, X[p.iDl:, 0], X[p.iDl:, 1])
                sl = -np.interp(xs, p.wall._xgrid, p.wall._sgrid)
                out['min_clearance_lower'] = float(np.min((p.wall.pos(sl)[:, 1] - yl)[1:]))
        area = 0.5 * np.sum(X[:-1, 0] * X[1:, 1] - X[1:, 0] * X[:-1, 1])
        out['contour_area'] = float(area)
        wi = np.arange(p.iDu + 1, p.iDl)
    else:
        w1, w2 = np.arange(0, p.iE + 1), np.arange(p.iD, n + 1)
        f1 = section_forces(X[w1], (cp + sigma)[w1], al)
        f2 = section_forces(X[w2], (cp + sigma)[w2], al)
        out.update({k: f1[k] + f2[k] for k in f1})
        out['xD_upper'], out['length'] = float(X[p.iD, 0]), float(X[p.iE, 0])
        hh, ss = p.h[::-1], p.cav[::-1]
        kap = p.wall.curvature(ss)
        out['cavity_area'] = float(np.trapezoid(hh + 0.5 * kap * hh ** 2, ss))
        out['max_thickness'] = float(np.max(hh))
        out['min_h'] = float(np.min(hh[1:-1]))
        wi = np.r_[np.arange(0, p.iE), np.arange(p.iD + 1, n + 1)]
    for side, sel in (('upper', wi[g[wi] < 0]), ('lower', wi[g[wi] > 0])):
        out['min_margin_' + side] = float(np.min(cp[sel] + sigma))
        out['min_margin_x_' + side] = float(X[sel[int(np.argmin(cp[sel] + sigma))], 0])
    out['min_wet_margin'] = float(np.min(cp[wi] + sigma))
    k = wi[int(np.argmin(cp[wi] + sigma))]
    out['min_wet_margin_x'], out['min_wet_margin_side'] = float(X[k, 0]), 'upper' if g[k] < 0 else 'lower'
    # flow checks at panel midpoints, evaluated just outside the contour
    mid = 0.5 * (X[1:] + X[:-1])
    nout = np.stack([d[:, 1], -d[:, 0]], axis=1) / ds[:, None]
    V = velocity(mid + 1e-7 * ds[:, None] * nout, X, g, al)
    t = d / ds[:, None]
    vn = np.sum(V * nout, axis=1)
    vt = np.sum(V * t, axis=1)
    out['max_vn_mid'], out['rms_vn_mid'] = float(np.max(np.abs(vn))), float(np.sqrt(np.sum(vn ** 2 * ds) / np.sum(ds)))
    e = vt - 0.5 * (g[1:] + g[:-1])
    out['max_vt_err_mid'] = float(np.max(np.abs(e)))
    p.mid, p.vn, p.vt = mid, vn, vt
    return out


# ----------------------------------------------------------------------------- outer solves
def _broyden(run, x0, dx, tol, limit, maxit=25, verbose=False):
    """Small dense root search; run(x) -> (problem, residual).  limit = max step per variable."""
    x = np.array(x0, float)
    p, f = run(x)
    k = len(x)
    J = np.zeros((k, k))
    for j in range(k):
        y = x.copy()
        y[j] += dx[j]
        J[:, j] = (run(y)[1] - f) / dx[j]
    for it in range(maxit):
        if verbose:
            print('    outer %2d  x %s  f %s' % (it, np.array2string(x, precision=6), np.array2string(f, precision=2)), flush=True)
        if np.all(np.abs(f) < tol):
            p.outer_iterations = it
            return p, x, f
        step = -np.linalg.solve(J, f)
        step *= min(1.0, float(np.min(np.asarray(limit(x)) / np.maximum(np.abs(step), 1e-300))))
        for _ in range(6):
            try:
                pn, fn = run(x + step)
                break
            except (RuntimeError, np.linalg.LinAlgError):
                step *= 0.5
        else:
            raise RuntimeError('outer search: no solvable neighbour')
        J += np.outer((fn - f) - J @ step, step) / (step @ step)
        x, f, p = x + step, fn, pn
    raise RuntimeError('outer search not converged: f = %s' % f)


def start_supercavity(wall, alpha, sDu, sDl, length, verbose=False, m=1.0, **kw):
    """Cold start: solve an easy length on a coarse mesh, then continue in length."""
    one = sDl <= wall.smin + 1e-12
    l, g, p = (1.2 if one else 2.0), None, None
    kw = {k: v for k, v in kw.items() if k not in ('guess', 'sigma0')}
    for s0 in (0.3 / (l - 0.5), 0.2, 0.5, 0.8):
        try:
            p = supercavity(wall, alpha, sDu, sDl, l, m=min(m, 1.0), sigma0=s0, **kw)
            break
        except (RuntimeError, np.linalg.LinAlgError):
            continue
    if p is None:
        raise RuntimeError('cold start failed')
    g, f = super_guess(p), 1.35
    while abs(l - length) > 1e-12:
        l2 = min(length, 1 + (l - 1) * f) if length > l else max(length, 1 + (l - 1) / f)
        try:
            p = supercavity(wall, alpha, sDu, sDl, l2, m=min(m, 1.0), guess=g, **kw)
            l, g = l2, super_guess(p)
            if verbose:
                print('    start: length %.4f sigma %.5f' % (l, p.qc ** 2 - 1), flush=True)
        except (RuntimeError, np.linalg.LinAlgError):
            f = 1 + 0.5 * (f - 1)
            if f < 1.01:
                raise
    return g


def solve_supercavity(wall, alpha, sDu, sDl=None, length=None, sigma=None, two_sided=False, guess=None,
                      tol=2e-5, verbose=False, symmetric=False, **kw):
    """Smoothly detached supercavity for a given length or a given cavitation number.

    sDu, sDl, length are starting values when they are unknowns.  sDl=None puts the lower
    detachment at the trailing edge (one-sided cavity).  Returns the converged problem."""
    if sDl is None:
        sDl = wall.smin
    if guess is None:
        guess = start_supercavity(wall, alpha, sDu, -sDu if symmetric else sDl, length, verbose=verbose, **kw)
    mem = dict(g=guess)

    def run(x):
        su = x[0]
        sl = -x[0] if symmetric else (x[1] if two_sided else sDl)
        l = x[-1] if sigma is not None else length
        p = supercavity(wall, alpha, su, sl, l, guess=mem['g'], **kw)
        mem['g'] = super_guess(p)
        f = [detachment_coefficient(p, 'upper')]
        if two_sided:
            f.append(detachment_coefficient(p, 'lower'))
        if sigma is not None:
            f.append(p.qc ** 2 - 1 - sigma)
        return p, np.array(f)

    x, dx = [sDu], [0.03 * sDu]
    lim = [0.25]
    if two_sided:
        x.append(sDl); dx.append(0.03 * abs(sDl)); lim.append(0.25)
    if sigma is not None:
        x.append(length); dx.append(0.02 * length); lim.append(0.2)
    p, x, f = _broyden(run, x, dx, tol, lambda z: np.array(lim) * np.abs(z), verbose=verbose)
    p.outer_residual = f
    return p


def solve_partial(wall, alpha, sE, sD, guess=None, tol=2e-5, verbose=False, **kw):
    """Partial cavity of given length with smooth detachment."""
    mem = dict(g=guess)

    def run(x):
        p = partial_cavity(wall, alpha, x[0], sE, guess=mem['g'], **kw)
        mem['g'] = partial_guess(p)
        return p, np.array([detachment_coefficient(p)])

    p, x, f = _broyden(run, [sD], [0.03 * sD], tol, lambda z: 0.25 * np.abs(z), verbose=verbose)
    p.outer_residual = f
    return p
