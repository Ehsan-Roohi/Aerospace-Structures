"""cavpanel 0.2 - 2-D panel method for wetted, partially cavitating and supercavitating sections.

Linear-strength vortex panels with the stream-function boundary condition (the family of
Drela 1989 and of Uhlman 1987/1989).  The closed contour is the wetted wall plus the cavity
surface.  Flow tangency on wall and cavity, constant cavity speed, continuous velocity at the
detachment points, cavity closure and the trailing-edge condition are ONE square nonlinear
system solved by Newton's method.  Unknowns are the wall speeds, the cavity shape, the cavity
speed qc = sqrt(1+sigma), the stream constant and (partial cavity only) the recovery amplitude.

Conventions: chord 1, free-stream speed 1 at angle alpha to the chord.  The contour is
traversed counter-clockwise (rear -> upper side -> nose -> lower side -> rear) and gamma is
the fluid speed along that direction, so gamma = -q on the upper and +q on the lower side.

0.2 adds cambered four-digit sections, sections with corners, and flat tunnel walls (Tunnel).
A cavity on the lower side is computed as an upper-side cavity of the mirrored section
(camber -m at incidence -alpha).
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


class Tunnel:
    """Flat walls parallel to the stream, 'height' chords apart.  The section is turned by alpha about
    'pivot' (chord coordinates), which lies on the centre line.

    A unit vortex at q between the walls has the stream function
    -(1/2pi) * ( ln|sinh(c(z-q))| - ln|sinh(c(z-conj q))| ), c = pi/(2 height), z from the lower wall.
    kernel() is this function without the free-space part ln|z-q|; it is smooth, so three Gauss points
    per panel are enough.  Constants that only shift the stream constant are dropped."""

    def __init__(self, height, alpha, pivot=(0.25, 0.0)):
        self.height, self.alpha, self.pivot = float(height), float(alpha), pivot
        g, w = np.polynomial.legendre.leggauss(3)
        self.g, self.w = 0.5 * (1 + g), 0.5 * w
        self.e = 0.5 * np.pi / self.height * np.exp(-1j * self.alpha)      # d(tunnel coordinate)/d(chord coordinate)

    def _z(self, x, y):
        return self.e * ((x - self.pivot[0]) + 1j * (y - self.pivot[1])) + 0.25j * np.pi

    def _axes(self, x, y):
        z = self._z(np.asarray(x), np.asarray(y))
        return z.real, z.imag

    def kernel(self, px, py, qx, qy, slopes=False):
        """Wall part for field points p and unit vortices q; with slopes also its derivatives with respect
        to px, py, qx, qy."""
        z, q = self._z(px, py), self._z(qx, qy)
        w, v = z - q, z - np.conj(q)
        r2, sh = w.real ** 2 + w.imag ** 2, np.sinh(w.real) ** 2
        near = r2 < 1e-10
        one = np.where(near, 1.0, r2)
        K = 0.5 * (np.log(np.where(near, 1 + (w.real ** 2 - w.imag ** 2) / 3, (sh + np.sin(w.imag) ** 2) / one))
                   - np.log(sh + np.sin(v.imag) ** 2)) / TWOPI
        if not slopes:
            return K
        small = r2 < 1e-6
        u = np.where(small, 1.0, w)
        G, B, e = np.where(small, w / 3, 1 / np.tanh(u) - 1 / u) / TWOPI, 1 / np.tanh(v) / TWOPI, self.e
        return K, ((G - B) * e).real, -((G - B) * e).imag, (B * np.conj(e) - G * e).real, (B * np.conj(1j * e) - G * 1j * e).real

    def weights(self, px, py, ax, ay, bx, by):
        """Integrals of the kernel against the two hat functions of the panels a->b."""
        dx, dy = bx - ax, by - ay
        L = np.hypot(dx, dy)
        w0 = w1 = 0.0
        for g, w in zip(self.g, self.w):
            k = self.kernel(px, py, ax + g * dx, ay + g * dy) * L * w
            w0, w1 = w0 + (1 - g) * k, w1 + g * k
        return w0, w1

    def add_shape_derivative(self, D, X, gam):
        """Adds the wall part of d psi_i / d X_k (field point and panel ends move)."""
        a, b, g0, g1 = X[:-1], X[1:], gam[:-1], gam[1:]
        d = b - a
        L = np.hypot(d[:, 0], d[:, 1])
        i = np.arange(len(X))
        for g, w in zip(self.g, self.w):
            q, s = a + g * d, w * ((1 - g) * g0 + g * g1)
            K, *k = self.kernel(X[:, 0:1], X[:, 1:2], q[:, 0], q[:, 1], slopes=True)
            for c in (0, 1):
                t = K * s * d[:, c] / L                                   # change of the panel length
                D[i, i, c] -= np.sum(k[c] * s * L, axis=1)
                D[:, :-1, c] -= (1 - g) * k[2 + c] * s * L - t
                D[:, 1:, c] -= g * k[2 + c] * s * L + t

    def velocity(self, P, X, gam):
        """Wall part of the velocity (u, v) at the points P."""
        a, d = X[:-1], np.diff(X, axis=0)
        L, out = np.hypot(d[:, 0], d[:, 1]), np.zeros((len(P), 2))
        for g, w in zip(self.g, self.w):
            q, s = a + g * d, w * ((1 - g) * gam[:-1] + g * gam[1:]) * L
            _, kx, ky, _, _ = self.kernel(P[:, 0:1], P[:, 1:2], q[:, 0], q[:, 1], slopes=True)
            out += np.stack([-(ky @ s), kx @ s], axis=1)
        return out


def influence(X, P=None, tunnel=None):
    """C with psi(P_i) = psi_inf(P_i) + sum_j C_ij gamma_j (gamma at the nodes X)."""
    P = X if P is None else P
    a, b, atA, atB = _pairs(P, X)
    w0, w1 = _weights(P[:, 0:1], P[:, 1:2], a[:, 0], a[:, 1], b[:, 0], b[:, 1], atA, atB)
    if tunnel is not None:
        e0, e1 = tunnel.weights(P[:, 0:1], P[:, 1:2], a[:, 0], a[:, 1], b[:, 0], b[:, 1])
        w0, w1 = w0 + e0, w1 + e1
    C = np.zeros((len(P), len(X)))
    C[:, :-1] -= w0
    C[:, 1:] -= w1
    return C


def shape_derivative(X, gam, tunnel=None):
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
    if tunnel is not None:
        tunnel.add_shape_derivative(D, X, gam)
    return D


def velocity(P, X, gam, alpha, tunnel=None):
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
    return out if tunnel is None else out + tunnel.velocity(P, X, gam)


# ----------------------------------------------------------------------------- walls
def _curve(t, v, cuts):
    """Cubic spline through dense points; at a cut only the position is continuous (curvature jump, corner)."""
    from scipy.interpolate import CubicSpline, PPoly
    if not len(cuts):
        return CubicSpline(t, v)
    e = [0, *cuts, len(t) - 1]
    return PPoly(np.hstack([CubicSpline(t[i:j + 1], v[i:j + 1]).c for i, j in zip(e[:-1], e[1:])]), t)


class Wall:
    """Wall given by a dense parametric curve; s = arclength from the first point of the two sides (the
    nose), positive on the upper side, negative on the lower side.  cuts: indices along lower rear -> nose
    -> upper rear where the curvature or the slope jumps.  nose: radius of the nose, a length scale for the
    mesh.  sTip: the forward-most point; it leaves s = 0 when the section is cambered."""

    def __init__(self, xu, yu, xl, yl, name='', cuts=(), nose=0.0):
        self.name, self.nose = name, nose
        self.symmetric = np.array_equal(xu, xl) and np.array_equal(yu, -np.asarray(yl))
        x = np.r_[xl[::-1][:-1], xu]
        y = np.r_[yl[::-1][:-1], yu]
        k = len(xl) - 1
        # two passes: spline on chord length, then on accurate arclength
        t = np.r_[0.0, np.cumsum(np.hypot(np.diff(x), np.diff(y)))]
        gx, gw = np.polynomial.legendre.leggauss(6)
        for _ in range(2):
            sx, sy = _curve(t, x, cuts), _curve(t, y, cuts)
            mid, half = 0.5 * (t[1:] + t[:-1]), 0.5 * np.diff(t)
            q = mid[:, None] + half[:, None] * gx[None]
            ds = half * np.sum(gw * np.hypot(sx(q, 1), sy(q, 1)), axis=1)
            t = np.r_[0.0, np.cumsum(ds)]
        self.s0 = t[k]
        self.sx, self.sy = _curve(t, x, cuts), _curve(t, y, cuts)
        self.smin, self.smax = -t[k], t[-1] - t[k]
        self.sTip = 0.0
        if not self.symmetric:
            lo, hi = -0.3, 0.3
            for _ in range(6):
                s = np.linspace(lo, hi, 2001)
                i = int(np.argmin(self.sx(s + self.s0)))
                self.sTip, lo, hi = float(s[i]), s[max(i - 2, 0)], s[min(i + 2, 2000)]
            if abs(self.sTip) < 1e-12:
                self.sTip = 0.0
        self._sgrid = np.linspace(self.sTip, self.smax, 20001)
        self._xgrid = self.sx(self._sgrid + self.s0)
        self._slow = -self._sgrid if self.symmetric else np.linspace(self.sTip, self.smin, 20001)
        self._xlow = self._xgrid if self.symmetric else self.sx(self._slow + self.s0)

    def reach(self, s):
        """Length scale of the flow at a detachment point; it stays finite when the point passes the nose."""
        return max(abs(s - self.sTip), 0.3 * self.nose)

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

    def s_lower(self, x):
        """Arclength (negative) of the lower-side point at abscissa x."""
        return float(np.interp(x, self._xlow, self._slow))

    def y_lower(self, x):
        return self.pos(np.interp(x, self._xlow, self._slow))[..., 1]

    def y_side(self, x, side):
        """Ordinate of the upper (side = 1) or lower (side = -1) surface at abscissa x, to roundoff."""
        s = np.interp(x, self._xgrid, self._sgrid) if side > 0 else np.interp(x, self._xlow, self._slow)
        for _ in range(3):
            d = self.sx(s + self.s0, 1)
            s = np.clip(s - np.where(np.abs(d) > 1e-3, (self.sx(s + self.s0) - x) / np.where(np.abs(d) > 1e-3, d, 1), 0), self.smin, self.smax)
        return self.pos(s)[..., 1]


def naca4(t=0.12, n=1200, camber=0.0, position=0.4):
    """NACA four-digit section with a closed trailing edge; the thickness is laid off normal to the mean
    line.  camber < 0 gives the mirror image."""
    p = np.sin(0.5 * np.pi * np.linspace(0, 1, n + 1))   # x = p**2, smooth at the nose
    if camber:                                               # one station at the curvature jump of the mean line
        k = int(np.argmin(np.abs(p - np.sqrt(position))))
        p[k] = np.sqrt(position)
    x = p * p
    y = 5 * t * (0.2969 * p - 0.1260 * x - 0.3516 * x ** 2 + 0.2843 * x ** 3 - 0.1036 * x ** 4)
    y[-1] = 0.0
    if not camber:
        return Wall(x, y, x, -y, 'NACA00%02d' % round(100 * t), nose=1.1019 * t * t)
    ahead = np.arange(n + 1) <= k
    d = np.where(ahead, position ** 2, (1 - position) ** 2)
    yc = camber * np.where(ahead, 2 * position * x - x * x, 1 - 2 * position + 2 * position * x - x * x) / d
    th = np.arctan(2 * camber * (position - x) / d)
    dx, dy = y * np.sin(th), y * np.cos(th)
    yc[-1] = 0.0
    name = '%sNACA%d%d%02d' % ('-' if camber < 0 else '', round(100 * abs(camber)), round(10 * position), round(100 * t))
    return Wall(x - dx, yc + dy, x + dx, yc - dy, name, cuts=(n - k, n + k), nose=1.1019 * t * t)


def plano_convex(t=0.06, r=0.0, n=1200):
    """Flat lower face, parabolic upper side y = 4 t x (1-x), the section of Uhlman and Jiang (MIT 1977).
    The leading edge is sharp (included angle 4t); r > 0 replaces it by a circle of that radius, tangent to
    both sides."""
    x = np.sin(0.5 * np.pi * np.linspace(0, 1, n + 1)) ** 2
    if not r:
        return Wall(x, 4 * t * x * (1 - x), x, 0 * x, 'plano-convex %g' % t, cuts=(n,))
    x1 = 2 * r / (4 * t)                                     # upper point of contact, by Newton's method
    for _ in range(50):
        d = 4 * t * (1 - 2 * x1)
        x1 -= (4 * t * x1 * (1 - x1) - r / np.hypot(1, d) - r) / d
    d = 4 * t * (1 - 2 * x1)
    xc = x1 + r * d / np.hypot(1, d)                         # centre (xc, r)
    a = np.arctan(d)                                         # slope of the upper side at the contact
    f = np.linspace(0, 1, 201)
    up, lo = np.pi - f * (0.5 * np.pi - a), np.pi + f * 0.5 * np.pi
    xu = np.r_[xc + r * np.cos(up), (x1 + (1 - x1) * x)[1:]]
    yu = np.r_[r + r * np.sin(up), (4 * t * (x1 + (1 - x1) * x) * (1 - x1 - (1 - x1) * x))[1:]]
    xl = np.r_[xc + r * np.cos(lo), (xc + (1 - xc) * x)[1:]]
    yl = np.r_[r + r * np.sin(lo), 0 * x[1:]]
    yl[200] = 0.0
    return Wall(xu, yu, xl, yl, 'plano-convex %g, nose radius %g' % (t, r), cuts=(n, n + 400), nose=r)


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
def solve_wetted(X, alpha, tunnel=None):
    """Closed section, first and last node both at the sharp trailing edge."""
    n = len(X)
    C = influence(X, tunnel=tunnel)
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

    def __init__(self, X, alpha, wet, law, move, amp_free, te_wet, A=0.5, qc=1.2, tunnel=None):
        self.X = np.array(X, float)
        self.tunnel = tunnel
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

    def init_gamma(self, edge=False):
        """Wall speeds that best satisfy tangency for the starting shape; 'edge' adds the condition for the speed close to a wetted trailing edge."""
        self._law()
        C = influence(self.X, tunnel=self.tunnel)
        n = len(self.X) - 1
        psi = self._psi_inf()
        A = np.c_[C[:n][:, self.wet], -np.ones(n)]
        b = -(psi[:n] + C[:n][:, self.li] @ self.gam[self.li])
        if self.te_wet:
            k = np.zeros((1, A.shape[1]))
            w = list(self.wet)
            k[0, w.index(0)] = k[0, w.index(n)] = 1
            A, b = np.vstack([A, k]), np.r_[b, 0.0]
            if edge:
                k = np.zeros((1, A.shape[1]))
                for i, c in ((0, 1), (1, -2), (2, 1), (n, -1), (n - 1, 2), (n - 2, -1)):
                    k[0, w.index(i)] = c
                A, b = np.vstack([A, k]), np.r_[b, 0.0]
        z = np.linalg.lstsq(A, b, rcond=None)[0]
        self.gam[self.wet] = z[:-1]
        self.psi0 = z[-1]

    def _psi_inf(self):
        return self.X[:, 1] * np.cos(self.alpha) - self.X[:, 0] * np.sin(self.alpha)

    def residual(self):
        self._law()
        n = len(self.X) - 1
        r = (self._psi_inf() + influence(self.X, tunnel=self.tunnel) @ self.gam - self.psi0)[:n]
        if self.te_wet:
            g = self.gam
            r = np.r_[r, g[0] + g[n], (g[0] - 2 * g[1] + g[2]) - (g[n] - 2 * g[n - 1] + g[n - 2])]
        return r

    def jacobian(self):
        n = len(self.X) - 1
        C = influence(self.X, tunnel=self.tunnel)
        D = shape_derivative(self.X, self.gam, self.tunnel)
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

    def solve(self, tol=1e-11, maxit=60, dmax=0.03, verbose=False, floor=0.0):
        """Damped Newton; dmax limits the cavity displacement per iteration.  A residual below 'floor' is accepted
        when it does not fall any more: long cavities and small closure zones reach rounding error above 1e-11."""
        r = self.residual()
        res = float(np.max(np.abs(r)))
        self.history = [res]
        nw, nm = len(self.wet), len(self.move)
        for it in range(maxit):
            if res < tol:
                break
            if it >= 20 and res > 0.3 * min(self.history[:-8]):
                if res < floor:
                    break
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
                if res < floor:
                    break
                raise RuntimeError('Newton line search failed at iteration %d' % it)
            res = float(np.max(np.abs(r)))
            self.history.append(res)
            if verbose:
                print('  it %2d  f %.3f  res %.3e  dy %.2e  qc %.6f  A %.4f' % (it, f, res, big, self.qc, self.A))
        self.converged = res < max(tol, 1e-9)
        if not self.converged:
            raise RuntimeError('Newton did not converge: residual %.3e' % res)
        return self


# ----------------------------------------------------------------------------- closure with a rounded end
CELLS = 10                                                     # cells in the closure zone on the standard mesh
POINT, POINT_CELL = 1e-5, 3e-5                                 # a zone on the wall shorter than POINT is left out; cell at such an end


def slow(xi):
    """Speed in the closure zone of a rounded end, relative to the cavity speed: the rear of a round body."""
    return np.sqrt(np.maximum(0.0, 1 - np.clip(xi, 0.0, 1.0) ** 2))


def zone_stations(zone, m, reach=None):
    """Distances from the end, 0 to zone (or to the shorter reach), equally spaced in angle."""
    k = max(3, int(round(CELLS * m)))
    a = 0.5 * np.pi if reach is None or reach >= zone else np.arccos(1 - reach / zone)
    return zone * (1 - np.cos(a * np.arange(k + 1) / k))


def fit_zone(solve, zone, tol=1e-8, maxit=25):
    """solve(zone) -> problem with a closure zone of that length; p.fit is the length that suits its thickness.
    Finds the zone with p.fit = zone by the secant method in ln(zone).  A zone too short to matter is left out (p.zone = 0).
    Newton's method can fail when the zone is far too short for the cavity, not when it is too long: longer ones are tried then."""
    old, fails = None, 0
    for _ in range(maxit):
        try:
            p = solve(zone)
        except (RuntimeError, np.linalg.LinAlgError):
            fails += 1
            if fails > 5:
                raise
            zone, old = max(1.7 * zone, 2 * POINT), None
            continue
        if not p.fit > 0:
            raise RuntimeError('the cavity has no thickness at the closure zone')
        if p.zone == 0:
            if p.fit < 1.5 * POINT:
                return p
            zone, old = p.fit, None
            continue
        f = np.log(p.fit / zone)
        if abs(f) < max(tol, 1e-10 / zone):                    # Newton's method leaves about 1e-11 in the thickness
            return p
        slope = -0.8 if old is None or old[0] == zone else (f - old[1]) / np.log(zone / old[0])
        old = zone, f
        zone = zone * np.exp(np.clip(-f / min(slope, -0.1), -0.4, 0.4))
    raise RuntimeError('the length of the closure zone did not converge')


def along(t):
    """Abscissa for shapes with a round end, whose thickness goes like the root of the distance from the end."""
    return 1 - np.sqrt(np.maximum(0.0, 1 - np.asarray(t, float)))


def smooth(x, xp, fp):
    """np.interp with cubics: the slope at a point is that of the parabola through it and its neighbours."""
    x, xp, fp = np.clip(np.asarray(x, float), xp[0], xp[-1]), np.asarray(xp, float), np.asarray(fp, float)
    d = np.diff(xp)
    s = np.diff(fp) / d
    g = np.r_[s[0], s[:-1] + np.diff(s) * d[:-1] / (d[:-1] + d[1:]), s[-1]]
    k = np.clip(np.searchsorted(xp, x, side='right') - 1, 0, len(d) - 1)
    h, t = d[k], (x - xp[k]) / d[k]
    return fp[k] + h * t * (g[k] + t * ((3 * s[k] - 2 * g[k] - g[k + 1]) + t * (g[k] + g[k + 1] - 2 * s[k])))


# ----------------------------------------------------------------------------- supercavity
def gap_velocity(p, k, d):
    """Mean velocity between the two sheets of the closed tail at station k when they are d apart."""
    n, Y = len(p.X) - 1, p.X.copy()
    Y[[k, n - k], 1] = 0.5 * (Y[k, 1] + Y[n - k, 1]) + 0.5 * d * np.array([1, -1])
    P = Y[[k, n - k]]
    psi = P[:, 1] * np.cos(p.alpha) - P[:, 0] * np.sin(p.alpha) + influence(Y, P, p.tunnel) @ p.gam
    return (psi[0] - psi[1]) / d


def settle_tail(p, seen=1e-5, **kw):
    """Moves the contact of the two sheets to where they meet in a cusp.

    At a common station the difference of the two stream-function equations is thickness * W, with W the
    velocity between the sheets.  It vanishes for an open station (W = 0) and for a closed one (thickness
    = 0), so the equations alone also allow sheets that stick together too early.  Free surfaces need
    thickness >= 0 and W >= 0: a closed station with W < 0 is opened to the thickness where W = 0 (more
    than 'seen' chords), the stations behind it to the cusp through the second and third open station
    ahead, and the system is solved again."""
    n = len(p.X) - 1
    k = np.arange(1, min(p.iDu, n - p.iDl))
    k = k[np.abs(p.X[k, 0] - p.X[n - k, 0]) < 1e-13]          # common stations, counted from the rear end
    p.reopened = 0
    for _ in range(40):
        t = p.X[k, 1] - p.X[n - k, 1]
        for j in k[t < 1e-8][::-1]:                           # closed stations, front-most first
            if gap_velocity(p, j, seen) < 0:
                break
        else:
            return p
        lo, hi = seen, 4 * seen
        while gap_velocity(p, j, hi) < 0:
            lo, hi = hi, 2 * hi
            if hi > 0.2:
                raise RuntimeError('the closed tail of the cavity does not settle')
        for _ in range(12):
            d = np.sqrt(lo * hi)
            lo, hi = (d, hi) if gap_velocity(p, j, d) < 0 else (lo, d)
        i, x, new = int(np.flatnonzero(k == j)[0]), p.X[k, 0], np.zeros(len(k))
        if i + 3 < len(k) and t[i + 3] > t[i + 2] > 0:
            a, b = t[i + 2] ** (2 / 3), t[i + 3] ** (2 / 3)
            new[:i + 1] = np.maximum(a - (b - a) / (x[i + 2] - x[i + 3]) * (x[:i + 1] - x[i + 2]), 0) ** 1.5
        new[i] = max(new[i], hi)
        for q in np.flatnonzero(new > 0):
            p.X[[k[q], n - k[q]], 1] = 0.5 * (p.X[k[q], 1] + p.X[n - k[q], 1]) + 0.5 * new[q] * np.array([1, -1])
        p.solve(**kw)
        p.reopened += 1
    raise RuntimeError('the closed tail of the cavity does not settle')


def supercavity(wall, alpha, sDu, sDl, length, m=1.0, lam=0.15, amp=0.6, nu=1.0, guess=None,
                hD=0.0006, hN=0.003, hw=0.03, hc=0.06, hE=0.006, growth=0.12, sigma0=None,
                hrel=None, tunnel=None, verbose=False, closure='linear', zone=None, **kw):
    """Cavity that detaches at sDu (upper) and sDl (lower) and closes behind the section.

    Closure: from x = xT = length - lam*(length - xD), xD being the front-most detachment, the surface speed falls linearly
    (nu = 1), q = qc*(1 - amp*xi**nu), and the cavity ends where the two surfaces meet.
    hrel limits the cell at a detachment point to that fraction of its distance from the forward-most point.
    'length' is the end of the computational contour; when the surfaces meet earlier, the
    remainder is a zero-thickness tail whose two sheets cancel exactly, so the solution up to
    the meeting point is the solution of the problem without tail (see cavity_end).

    closure='round' (version 0.4.0): the speed is constant up to a zone at the end and falls there as
    q = qc*sqrt(1 - xi**2) to a stagnation point; the zone is half as long as the cavity is thick where it
    starts.  lam, amp and nu are not used then.  'zone' prescribes the length of the zone instead."""
    if closure == 'round' and zone is None:
        o = dict(m=m, hD=hD, hN=hN, hw=hw, hc=hc, hE=hE, growth=growth, hrel=hrel, tunnel=tunnel, verbose=verbose, **kw)
        mem = dict(g=guess)
        if guess is None or 'zone' not in guess:               # start from the linear law
            mem['g'] = rounded_guess(supercavity(wall, alpha, sDu, sDl, length, guess=guess, sigma0=sigma0, **o))

        def run(z):
            p = supercavity(wall, alpha, sDu, sDl, length, guess=mem['g'], closure='round', zone=z, **o)
            mem['g'] = super_guess(p)
            return p
        return fit_zone(run, mem['g']['zone'])
    pu, pl = wall.pos(sDu), wall.pos(sDl)
    hu, hl = (min(hD, hrel * abs(sDu - wall.sTip)), min(hD, hrel * abs(sDl - wall.sTip))) if hrel else (hD, hD)
    sw = spaced(sDu, sDl, [(sDu, hu), (0.0, hN), (sDl, hl)], hw, growth, m)
    Lu, Ll = length - pu[0], length - pl[0]
    xT = length - (lam * max(Lu, Ll) if zone is None else zone)      # front-most detachment: the mirrored section gives the mirrored cavity
    # Both surfaces share their stations behind xc: where they coincide (zero-thickness tail),
    # unequal nodes would make the two polylines cross and Newton's method stall.
    x1 = max(1.0, pu[0], pl[0])
    xc = max(xT, x1 + 0.1 * (length - x1))
    if zone is None:
        ends = [(length, hE), (xT, 4 * hE)]
        aft = spaced(length, xc, ends, hc, growth, m)
    else:                                                      # common stations in the zone, and ahead of it as far as x1 allows
        cap = length - zone_stations(zone, m)
        ends = [(xT, (cap[-2] - cap[-1]) * m)]
        xc = max(x1 + 0.1 * (length - x1), xT - 6 * zone)
        aft = np.r_[cap, spaced(xT, xc, ends, hc, growth, m)[1:]] if xc < xT - zone else cap
        xc = float(aft[-1])
    xu = np.r_[aft, spaced(xc, pu[0], [(pu[0], hu)] + ends, hc, growth, m)[1:]]
    if zone is None or xT - pl[0] > 0.3 * zone:
        xl = np.r_[spaced(pl[0], xc, [(pl[0], hl)] + ends, hc, growth, m)[:-1], aft[::-1]]
    else:                                                      # the lower surface starts inside the zone, or close ahead of it
        xl = length - zone_stations(max(zone, Ll), m, Ll)[::-1]
    f = lambda x: np.where(x > xT, (np.maximum(x - xT, 0) / (length - xT)) ** nu, 0.0)
    tu, tl = (xu - pu[0]) / Lu, (xl - pl[0]) / Ll
    if guess is not None:
        yE, qc = guess['yE'], guess['qc']
        shape = (lambda v, a, b: smooth(along(v), along(a), b)) if 'zone' in guess else np.interp
        yu = shape(tu, guess['tu'], guess['du']) + pu[1] + (yE - pu[1]) * tu
        yl = shape(tl, guess['tl'], guess['dl']) + pl[1] + (yE - pl[1]) * tl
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
    if zone is None:
        law = {i: (-1.0, float(f(X[i, 0]))) for i in range(0, iDu + 1)}
        law.update({i: (1.0, -float(f(X[i, 0]))) for i in range(iDl, n + 1)})
    else:
        q = slow((X[:, 0] - xT) / zone)
        law = {i: (-float(q[i]) if i <= iDu else float(q[i]), 0.0) for i in [*range(0, iDu + 1), *range(iDl, n + 1)]}
    move = [((i,), (0.0, 1.0)) for i in range(1, iDu)] + [((i,), (0.0, 1.0)) for i in range(iDl + 1, n)]
    move.append(((0, n), (0.0, 1.0)))
    p = CavityProblem(X, alpha, np.arange(iDu + 1, iDl), law, move, False, False, A=amp, qc=qc, tunnel=tunnel)
    p.init_gamma(edge=zone is not None)
    p.solve(verbose=verbose, **(kw if zone is None else {'floor': 1e-9, **kw}))
    p.kind, p.iDu, p.iDl, p.sw, p.wall = 'super', iDu, iDl, sw, wall
    p.length, p.lam, p.nu, p.sDu, p.sDl, p.xT, p.closure, p.zone = length, lam, nu, sDu, sDl, xT, closure, zone
    if zone is None:
        settle_tail(p, verbose=verbose, **kw)
    else:
        x = cap[1:]                                            # thickness in the zone; ahead of its first node the lower surface has the height of that node
        t = p.X[1:len(cap), 1] - np.interp(x, p.X[iDl:, 0], p.X[iDl:, 1])
        if not np.all(t > 0):
            raise RuntimeError('the surfaces cross at the rounded end')
        p.fit, p.A = 0.5 * float(t[-1]), 0.0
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
    return dict(tu=tu[::-1], du=du[::-1], tl=tl, dl=dl, yE=yE, qc=p.qc, **({} if p.zone is None else dict(zone=p.zone)))


def rounded_guess(p):
    """The shape of a supercavity with the linear law, given a round end at the same place: behind the start of the
    recovery zone the thickness goes like the root of the distance from the end."""
    g, xu, yu, xl, yl, L = super_guess(p), p.X[:p.iDu + 1, 0][::-1], p.X[:p.iDu + 1, 1][::-1], p.X[p.iDl:, 0], p.X[p.iDl:, 1], p.length
    x0 = max(p.xT, 1.0 + 0.2 * (L - 1.0), xl[0])
    up, lo = (lambda v: np.interp(v, xu, yu)), (lambda v: np.interp(v, xl, yl))
    half = 0.5 * float(up(x0) - lo(x0))
    zone = min(0.6 * half, 0.5 * (L - x0))
    a = L - (L - x0) * (1 - np.linspace(0, 1, 60)) ** 2          # stations behind x0, closer together at the end
    h, mean = half * np.sqrt((L - a) / (L - x0)), 0.5 * (up(a) + lo(a))
    Xu, Yu = np.r_[xu[xu < x0], a], np.r_[yu[xu < x0], mean + h]
    Xl, Yl = np.r_[xl[xl < x0], a], np.r_[yl[xl < x0], mean - h]
    if xl[0] >= x0:
        Yl[0] = yl[0]
    yE = float(mean[-1])
    tu, tl = (Xu - Xu[0]) / (L - Xu[0]), (Xl - Xl[0]) / (L - Xl[0])
    g.update(tu=tu, du=Yu - (Yu[0] + (yE - Yu[0]) * tu), tl=tl, dl=Yl - (Yl[0] + (yE - Yl[0]) * tl), yE=yE, zone=float(zone))
    return g


# ----------------------------------------------------------------------------- partial cavity
def partial_cavity(wall, alpha, sD, sE, m=1.0, lam=0.15, nu=1.0, guess=None,
                   hD=0.0008, hN=0.004, hw=0.03, hc=0.015, hE=0.004, hT=0.004, growth=0.12,
                   sigma0=1.0, hrel=None, tunnel=None, verbose=False, closure='linear', zone=None, **kw):
    """Upper-side cavity from sD to the reattachment point sE; the recovery amplitude is an
    unknown, fixed by finite velocity at the reattachment point.

    closure='round' (version 0.4.0): the speed is constant up to a zone at the end and falls there as
    q = qc*sqrt(1 - xi**2); the zone is as long as the cavity is thick where it starts.  The end lies in a
    corner of the flow, and its speed is an unknown that comes out as zero.  lam and nu are not used then.
    For a thin cavity the zone would be shorter than POINT chords; it is left out (zone=0), and p.fit is an estimate
    of its length from the thickness c*sqrt(distance), 1.6*c**2."""
    S, s1 = wall.smax, wall.smin
    if closure == 'round' and zone is None:
        o = dict(m=m, hN=hN, hw=hw, hc=hc, hE=hE, hT=hT, growth=growth, hD=hD, hrel=hrel, tunnel=tunnel, verbose=verbose, **kw)
        mem = dict(g=guess)
        if guess is None or 'zone' not in guess:               # start from the linear law
            mem['g'] = partial_guess(partial_cavity(wall, alpha, sD, sE, guess=guess, sigma0=sigma0, **o))
            H = float(np.max(mem['g']['h']))
            mem['g']['zone'], mem['g']['l'] = H * min(0.8, 22 * H / (sE - sD + 25 * H)), sE - sD

        def run(z):
            if z < (1.5 if mem['g'].get('point') else 1.0) * POINT:
                z = 0.0                                        # thin cavity: the speed is constant up to the end itself
            p = partial_cavity(wall, alpha, sD, sE, guess=mem['g'], closure='round', zone=z, **o)
            mem['g'] = partial_guess(p)
            return p
        r = (sE - sD) / mem['g']['l']                          # the zone grows with a high power of the length
        return fit_zone(run, min(mem['g']['zone'] * r ** (4 if r > 1 else 2), 0.4 * (sE - sD)))
    hD = min(hD, hrel * wall.reach(sD)) if hrel else hD
    sT = sE - (lam * (sE - sD) if zone is None else zone)
    if zone is None:
        aft = spaced(S, sE, [(S, hT), (sE, hE)], hw, growth, m)
        cav = spaced(sE, sD, [(sE, hE), (sD, hD), (0.0, hN), (sT, 2 * hE)], hc, growth, m)
    elif zone == 0:
        hz = min(hE, POINT_CELL)
        aft = spaced(S, sE, [(S, hT), (sE, hz)], hw, growth, m)
        cav = spaced(sE, sD, [(sE, hz), (sD, hD), (0.0, hN)], hc, growth, m)
    else:
        cap = sE - zone_stations(zone, m)
        hz = (cap[-2] - cap[-1]) * m
        aft = spaced(S, sE, [(S, hT), (sE, min(hE, hz))], hw, growth, m)
        cav = np.r_[cap, spaced(sT, sD, [(sT, hz), (sD, hD), (0.0, hN)], hc, growth, m)[1:]]
    fore = spaced(sD, s1, [(sD, hD), (0.0, hN), (s1, hT)], hw, growth, m)
    f = lambda s: np.where(s > sT, (np.maximum(s - sT, 0) / (sE - sT)) ** nu, 0.0)
    nrm = wall.normal(cav[1:-1])
    t = (cav[1:-1] - sD) / (sE - sD)
    if guess is not None:
        h = smooth(along(t), along(guess['t']), guess['h']) if 'zone' in guess else np.interp(t, guess['t'], guess['h'])
        qc, A = guess['qc'], guess['A']
    else:
        h = 0.10 * (sE - sD) * 4 * t ** 1.2 * (1 - t) ** 1.5
        qc, A = np.sqrt(1 + sigma0), 0.35
    X = np.vstack([wall.pos(aft), wall.pos(cav[1:-1]) + h[:, None] * nrm, wall.pos(fore)])
    n = len(X) - 1
    iE = len(aft) - 1
    iD = iE + len(cav) - 1
    if zone is None:
        law = {i: (-1.0, float(f(s))) for i, s in zip(range(iE, iD + 1), cav)}
    else:
        law = {i: (-float(slow((s - sT) / zone)) if zone else -1.0, 0.0) for i, s in zip(range(iE + 1, iD + 1), cav[1:])}
    move = [((i,), tuple(d)) for i, d in zip(range(iE + 1, iD), nrm)]
    wet = np.r_[np.arange(0, iE + (zone is not None)), np.arange(iD + 1, n + 1)]
    p = CavityProblem(X, alpha, wet, law, move, zone is None, True, A=A, qc=qc, tunnel=tunnel)
    p.init_gamma(edge=zone is not None)
    p.solve(verbose=verbose, **(kw if zone is None else {'floor': 1e-9, **kw}))
    p.kind, p.iE, p.iD, p.cav, p.fore, p.aft, p.wall = 'partial', iE, iD, cav, fore, aft, wall
    p.sD, p.sE, p.lam, p.nu, p.sT, p.closure, p.zone = sD, sE, lam, nu, sT, closure, zone
    p.h = np.r_[0.0, np.sum((X_free(p) - wall.pos(cav[1:-1])) * nrm, axis=1), 0.0]
    if zone == 0:
        e = (sE - cav) / hz
        k = (e > 3) & (e < 40)
        c = float(np.sum(p.h[k] * np.sqrt(sE - cav[k])) / np.sum(sE - cav[k]))
        p.fit, p.A = max(1e-3 * POINT, 1.6 * c * c if c > 0 else 0.0), 0.0
    elif zone is not None:
        p.fit, p.A = float(p.h[len(cap) - 1]), 0.0
    return p


def X_free(p):
    return p.X[p.iE + 1:p.iD]


def partial_guess(p):
    t = (p.cav - p.sD) / (p.sE - p.sD)
    return dict(t=t[::-1], h=p.h[::-1], qc=p.qc, A=p.A, **({} if p.zone is None else dict(zone=p.zone or p.fit, l=p.sE - p.sD, point=p.zone == 0)))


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
        R = min(window * abs(p.sDu - p.wall.sTip), 0.03)
    elif p.kind == 'super':
        r, i = (p.sw[1:-1] - p.sDl)[::-1], np.arange(p.iDl - 1, p.iDu, -1)
        R = min(window * abs(p.sDl - p.wall.sTip), 0.03)
    else:
        r, i = p.sD - p.fore[1:-1], np.arange(p.iD + 1, len(p.X) - 1)
        R = min(window * p.wall.reach(p.sD), 0.03)
    k = max(6, int(np.searchsorted(r, R)))
    r, i = r[:k], i[:k]
    y = np.log(np.abs(p.gam[i]) / p.qc)
    B = np.stack([(r / r[-1]) ** e for e in (0.5, 1.5, 2.5)], axis=1)
    return float(np.linalg.lstsq(B, y, rcond=None)[0][0] / np.sqrt(r[-1]))


def loaded_surface(p):
    """The section's own surface with the pressure above the cavity pressure that acts on it: open polylines (X, over).
    Under the cavity that is zero as far as the cavity speed is constant. Under the closure zone it is the pressure of
    the cavity surface at the same station. The closure zone of a short supercavity starts ahead of the trailing edge."""
    over = p.qc ** 2 - p.gam ** 2
    if p.kind == 'partial':
        X = p.X.copy()
        X[p.iE:p.iD + 1] = p.wall.pos(p.cav)
        return [(X, over)]
    S = [(p.X[p.iDu:p.iDl + 1], over[p.iDu:p.iDl + 1])]
    if p.zone is None:
        q = lambda x: p.qc * (1 - p.A * ((x - p.xT) / (p.length - p.xT)) ** getattr(p, 'nu', 1.0))
    else:
        q = lambda x: p.qc * slow((x - p.xT) / p.zone)
    for i, y, way in ((p.iDu, 'y_upper', -1), (p.iDl, 'y_lower', 1)):
        a = max(p.xT, float(p.X[i, 0]))
        if a < 1:
            x = np.linspace(a, 1.0, 65)[::way]
            S.append((np.c_[x, getattr(p.wall, y)(x)], p.qc ** 2 - q(x) ** 2))
    return S


def surface_loads(p):
    """Force coefficients of the section from the pressure on its own surface."""
    f = [section_forces(X, v, p.alpha) for X, v in loaded_surface(p)]
    return {k: sum(v[k] for v in f) for k in f[0]}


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
    out.update(surface_loads(p))
    if p.kind == 'super':
        out['xD_upper'], out['xD_lower'] = float(X[p.iDu, 0]), float(X[p.iDl, 0])
        out['contour_end'], out['yE'] = float(p.length), float(X[0, 1])
        out['length'], out['min_wake_thickness'], out['max_cavity_thickness'] = cavity_end(X, p.iDu, p.iDl)
        out['x_constant_pressure_end'] = float(p.xT)
        if p.zone is None:
            xe, x0 = out['length'], min(X[p.iDu, 0], X[p.iDl, 0])  # closure parameters without the tail
            out['effective_lam'] = float((xe - p.xT) / (xe - x0))
            out['effective_amp'] = float(p.A * (xe - p.xT) / (p.length - p.xT))
        else:
            out['length'], out['zone'] = float(p.length), float(p.zone)
        xs = np.linspace(X[p.iDu, 0], min(1.0, p.length), 400)
        yc = np.interp(xs, X[:p.iDu + 1, 0][::-1], X[:p.iDu + 1, 1][::-1])
        if p.wall.name != 'circle':
            out['min_clearance_upper'] = float(np.min((yc - p.wall.y_upper(xs))[1:]))
            if X[p.iDl, 0] < 0.999:
                xs = np.linspace(X[p.iDl, 0], min(1.0, p.length), 400)
                yl = np.interp(xs, X[p.iDl:, 0], X[p.iDl:, 1])
                out['min_clearance_lower'] = float(np.min((p.wall.y_lower(xs) - yl)[1:]))
            u, v = X[1:p.iDu], X[p.iDl + 1:-1]                 # gap between cavity and section at the cavity nodes
            u, v = u[u[:, 0] < 1], v[v[:, 0] < 1]
            out['min_gap_upper'] = float(np.min(u[:, 1] - p.wall.y_side(u[:, 0], 1)))
            out['min_gap_lower'] = float(np.min(p.wall.y_side(v[:, 0], -1) - v[:, 1])) if len(v) else 0.0
        area = 0.5 * np.sum(X[:-1, 0] * X[1:, 1] - X[1:, 0] * X[:-1, 1])
        out['contour_area'] = float(area)
        wi = np.arange(p.iDu + 1, p.iDl)
    else:
        out['xD_upper'], out['length'] = float(X[p.iD, 0]), float(X[p.iE, 0])
        hh, ss = p.h[::-1], p.cav[::-1]
        kap = p.wall.curvature(ss)
        out['cavity_area'] = float(np.trapezoid(hh + 0.5 * kap * hh ** 2, ss))
        out['max_thickness'] = float(np.max(hh))
        if p.zone is not None:
            out['zone'], out['end_speed'] = float(p.zone or p.fit), float(g[p.iE])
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
    V = velocity(mid + 1e-7 * ds[:, None] * nout, X, g, al, p.tunnel)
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
    kw = {k: v for k, v in kw.items() if k not in ('guess', 'sigma0')}   # with closure='round' the first solution has the linear law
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

    far = lambda s: abs(s - wall.sTip)
    x, dx = [sDu], [0.03 * far(sDu)]
    lim = [lambda s: 0.25 * far(s)]
    if two_sided:
        x.append(sDl); dx.append(0.03 * far(sDl)); lim.append(lim[0])
    if sigma is not None:
        x.append(length); dx.append(0.02 * length); lim.append(lambda l: 0.2 * abs(l))
    p, x, f = _broyden(run, x, dx, tol, lambda z: [g(v) for g, v in zip(lim, z)], verbose=verbose)
    p.outer_residual = f
    return p


def solve_partial(wall, alpha, sE, sD, guess=None, tol=2e-5, verbose=False, **kw):
    """Partial cavity of given length with smooth detachment."""
    mem = dict(g=guess)

    def run(x):
        p = partial_cavity(wall, alpha, x[0], sE, guess=mem['g'], **kw)
        mem['g'] = partial_guess(p)
        return p, np.array([detachment_coefficient(p)])

    p, x, f = _broyden(run, [sD], [0.03 * wall.reach(sD)], tol, lambda z: [0.25 * wall.reach(z[0])], verbose=verbose)
    p.outer_residual = f
    return p
