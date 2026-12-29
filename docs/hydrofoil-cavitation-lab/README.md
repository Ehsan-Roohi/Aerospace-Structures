# Direct cavitation inputs and evidence

The default pages now accept either cavitation number sigma, or speed, absolute ambient pressure and fresh-water temperature. Hydrofoil geometry/incidence and disk/cylindrical-afterbody dimensions are inputs; a cavity length is not requested in this mode. Fresh-water saturation properties use IAPWS SR1-86(1992).

- [Direct hydrofoil / disk interface](index.html)
- [Disk and dry cylindrical afterbody](axisymmetric-cavity.html)
- [Actual direct-solver checks and complete shape evidence](validation/forward-problems.html)
- [Published cavity-shape comparisons](validation/cavity-shape-comparison.html)
- [Recent BEM and cavitation methods](validation/recent-methods.html)
- [Supplied 2024 cylinder BEM paper: equations and code availability](validation/paper-2024-method.html)
- [Recent Semenenko-lineage studies, measured spatial data and signed cone fits](validation/recent-supercavitation.html)
- [Cavity panel method for hydrofoils: regimes, checks, mesh, closure and limits](validation/cavity-panel.html)
- [Cavity panel method: cambered sections and comparison with experiments](validation/cavity-panel-experiments.html)
- [Cavity panel method: comparison with a flat plate and a circular arc](validation/cavity-panel-parkin.html)
- [Developed cavity behind a sphere or spheroid: method, checks and comparison](validation/body-cavity.html)
- [Drag of disk, cone, sphere and spheroid with a cavity: calculated against measured](validation/drag-measurements.html)
- [Earlier hydrofoil solver: initialization repair, admitted research case and retained failures](validation/hydrofoil-repair.html)

The current disk forward driver (0.1.2) expands a fresh length bracket in either direction when required: L/R 2–24 initially, down to 1 and 0.5 for high sigma or up to 48, 80 and 160 for low sigma. Disk Automatic mesh starts at 32 cavity bands and may retry at 128 only after a converged shape fails its independent field audit. Both attempts share one time budget. Physical inputs and admission thresholds are unchanged; manual meshes remain fixed. [Current speed-range evidence](validation/disk-speed-range-012.html) records the 10 and 80 m/s extensions, complete signed fields, retained failures and source equivalence. The [0.1.1 snapshot](validation/disk-speed-range.html) preserves the earlier 37–60 m/s evidence; reproduce that historical source at Git commit c9ea0d5a463d1ab189b46162a5cef032105e3dc8. These finite numerical domains are not an all-sigma or experimental accuracy qualification.

The disk BEM solves separation to a mathematical Riabouchinsky image disk; that endpoint is not a validated natural closure. A cylindrical afterbody must remain entirely inside the gas envelope. The separate Semenenko option is explicitly a semiempirical disk reference, not a new BEM solve. No general partly wetted cylinder or nonzero-incidence axisymmetric solution is inferred. A separate analytical estimate supports disk, cone (full apex 30-180 degrees) and flat/conical-nose cylindrical afterbodies. Cone-specific Semenenko Eqs.35-36 and explicit generic asymptotic dimensions are selectable; the main-envelope Eq.51 retains finite endpoints. Its cylinder check is geometric containment, not a full-cylinder pressure/drag solution.

Hydrofoil sections (NACA four-digit, 4 to 20 percent thick, symmetric or cambered, -10 to 10 degrees) are solved by the cavity panel method, `cavity-panel.js` 0.4.0. One closed contour holds the wetted wall and the cavity surface. Linear-strength vortex panels with a stream-function condition give wall speed, cavity shape and cavity speed together, by Newton's method, for the given sigma. Detachment points and cavity length are results, and so is the regime: fully wetted, partial cavity on one side or on both, supercavity with one side wetted, supercavity with a partial cavity on the other side, or supercavity with both sides detached. A solution is shown only if Cp + sigma >= 0 at every wetted node and the gap between cavity and section is not negative at any cavity node or at the trailing edge, with a roundoff allowance only. Everything else stays unresolved and is never reported as "no cavity". The end of a cavity is modelled: it is rounded. In a short closure zone, about as long as the cavity is thick, the speed on the cavity falls to zero, so the flow comes to rest at the end and Cp = 1 there. No constant is fitted. Lift, drag and moment are the pressure forces on the section's own surface; under the closure zone that pressure is modelled too.

For NACA 0012 at 4 degrees in water at 20 degrees C and 1 atm the steady solutions are: no cavity up to 11.3 m/s, a partial cavity from 11.4 to 14.6 m/s, a supercavity from the upper side from 14.7 to 25.2 m/s, and a supercavity from both sides from 25.9 m/s on (computed up to 60 m/s). From 25.4 to 25.8 m/s the lower side carries a partial cavity of its own; at 25.3 m/s that cavity is too short to be resolved. At 0 degrees equal partial cavities on both sides start below sigma = 0.414. A map of 384 conditions (six symmetric sections, 0 to 10 degrees, 8 to 45 m/s) has 270 that cavitate; 250 of these are solved with the automatic mesh and 20 stay unresolved, most of them between 11 and 20 m/s on sections up to 9 percent thick at 4 degrees or more, where the cavity starts at the tip of the nose. The earlier search could not resolve 20 m/s because it only looked for a cavity that closes on the section, and that type ends at sigma = 0.922 while the target is 0.496. The model is steady, inviscid and two-dimensional, and the end of the cavity is modelled. [Method, checks and limits](validation/cavity-panel.html).

A map of six cambered sections (-4 to 10 degrees, same speeds) has 302 conditions that cavitate; 294 are solved and 8 stay unresolved, all at 6 degrees or more and up to 13 m/s. The method was compared with two water-tunnel experiments, NACA 4412 at Caltech (1956) and a thin plano-convex section at MIT (1977). For NACA 4412 at 10 and 12 degrees the lift of a long supercavity differs from the measured one by -1 to +9 percent, and the drag is 9 to 17 percent too high. With both sides detached the lift is 0.02 to 0.06 too low and the drag 13 to 36 percent too high. The length of a partial cavity is close on the thin section up to 4 degrees and much too long at larger angles. No parameter was adjusted to the measurements. [Comparison, cambered sections and data](validation/cavity-panel-experiments.html). The Python reference, with the closure of version 0.3.1, was also compared with the flat plate and the circular arc of Parkin (Caltech, 1956), whose cavities start at sharp edges: with the cavity starting at the leading edge, lift and drag are within 3 to 5 percent (rms) on the arc and for long cavities on the plate. For short cavities on the plate the lift is too low, and the drag of single tests is up to 44 percent too high. [Comparison and data](validation/cavity-panel-parkin.html).

The [sphere and spheroid page](axisymmetric.html) has two solvers. Fully wetted flow uses source rings, `axisymmetric.js` 0.1.0. It gives the pressure and the area below vapour pressure. Without a cavity Cp depends on the shape only, so vapour pressure, ambient pressure and speed change sigma, the pressures and that area, but not Cp. The developed cavity uses ring-vortex panels with a free surface, `axisymmetric-body-cavity.js` 0.1.0. It gives the start of the cavity from the smooth-detachment condition, its shape, length and volume, the pressure on the body and the drag, for bodies 1 to 8 diameters long and sigma of 0.01 and more. The cavity is closed by a mirror image of the front of the body (Riabouchinsky) and has to end behind the body; for a sphere that needs sigma below 0.728. A solution is shown only if Cp + sigma is not negative on the wetted wall, the cavity stays outside the body, the drag agrees with the momentum balance within 0.5 percent, and two meshes agree within 2 percent. For a sphere the cavity starts within 1.0 degree and the drag lies within 2.3 percent of the calculation of Brennen (1969). The drag is 15 to 21 percent above measured values for a sphere and 24 to 34 percent for a spheroid two diameters long, and the cavity starts at 58 to 63 degrees from the front where 69 to 88 were measured, because the model has no boundary layer. [Method, checks and comparison](validation/body-cavity.html).

```
node validation/test-cavity-panel.cjs layers
node validation/test-cavity-panel.cjs system
node validation/test-cavity-panel.cjs closure
node validation/test-cavity-panel.cjs case 20
node validation/test-cavity-panel.cjs cambered
node validation/test-cavity-panel.cjs logic
node validation/body-cavity/verify.cjs
node validation/test-measured-error.cjs
```

Below each result the pages state how far such results are from measurements. The sphere and spheroid page also shows the measured drag at the same sigma next to the calculated one, where a test exists. All these statements are in `measured-error.js`; the last test calculates their numbers again from the stored data.

The earlier hydrofoil path, core 0.3.4 and forward driver 0.1.6, is no longer used by the page. Its files and records stay. In that path a closed numerical probe is retained for detachment evaluation even when its geometry is rejected; an unresolved endpoint probe never contributes to the detachment bracket. Stricter detachment defaults reduce initialization dependence, while any stricter caller tolerance is preserved. The driver includes a two-mesh fully wetted check and automatic partial-sheet endpoint search. Geometry-matched initialization continuation and a separately recorded neutral retry reduce numerical branch losses; every candidate is solved afresh and physical failures are not retried into acceptance. Some NACA 0020 research configurations pass the declared discrete and sampled screens, but with this driver the NACA 0012 case at 4 degrees, 20 m/s and atmospheric pressure remained unresolved/rejected. The finer-mesh attempt also retains an unresolved target-pressure margin. These are research results, not mesh or experimental accuracy qualifications. Cloud shedding is not predicted.

Existing inverse case files remain supported at [hydrofoil inverse](inverse-hydrofoil.html) and [disk inverse](axisymmetric-inverse.html); they keep their original prescribed-length definition. Stored results are never treated as fresh calculations.

---

## Current axisymmetric C1 update (2026-10-31)

The developed-disk application now uses `axisymmetric-cavity-c1.js` with a C1 curved meridian, C2 spline sheet and oversampled no-penetration equations. [Current numerical verification and matched Brennen Cp](validation/c1-cavity.html) include full signed fields, Nc32–256 refinement, exact sphere and direct Biot–Savart controls, separately executed SciPy parity, whole-panel geometry guards and declared-trace checks. No experimental validation is claimed. Individual cases still require their field screens and refinement; the separate 2D cavity branch remains unqualified. Old polygon and constant-source implementations/results remain available as historical baselines.

Reproduce the current implementation with `node validation/c1-cavity-verify.cjs --full`, `node validation/c1-reviewed-verify.cjs` and `node validation/curved-cavity-ui-smoke.cjs`. The older UI harnesses below describe their historical controllers.

# Hydrofoil Cavitation Lab 0.3.3

From here on this file is the record of the earlier hydrofoil solver and of the first axisymmetric versions. The hydrofoil page now uses the cavity panel method described above.

Version 0.3.3 adds **Automatic smooth detachment · research**, with a mandatory unchanged wetted-pressure screen. It improves the default detachment defect but still rejects its physical pressure inconsistency. The developed-disk page now uses a continuous linear-vortex browser solver, independently matched to a Python reference, with nodal reconstruction and direct field diagnostics both visible. Field accuracy remains unqualified. [New complete comparison](validation/index.html#smooth-detachment) · [Method and reproduction](validation/bem-upgrade-method.md).

Current added checks: `node validation/smooth-detachment-verify.cjs`, `node validation/nodal-cavity-verify.cjs`, `node validation/nodal-cavity-ui-smoke.cjs`. Earlier constant-source tests remain historical checks of that retained implementation; its previous UI harness describes the previous controller.

An isolated **research prototype** for steady, two-dimensional partial-sheet cavitation. It does not change the published Wing AeroStruct solver. [Evidence and figures](validation/index.html).

Version 0.3.0 adds normal-offset cambered NACA4 geometry and a **separate true 3-D axisymmetric ring BEM**. [Open axisymmetric body mode](axisymmetric.html). That mode computes fully wetted flow around a sphere or prolate spheroid and the Bernoulli inception indicator only; at that version it did **not** solve a developed axisymmetric cavity; the solver described above was added on 28 December 2026. Its equations, self-panel integration, independent controls and recorded failed coarse-mesh gates are in [axisymmetric-method.md](validation/axisymmetric-method.md).

Version 0.3.1 fixes rejected-trial presentation: failed cavity values are diagnostics, accepted-result exports are disabled, and saved JSON keeps the rejected trial separately. The scientific qualification and numerical equations are unchanged.

Version 0.3.2 adds a separate equilibrium-pressure screen: every wetted centroid must satisfy Cp + σ ≥ 0. The default cavity equations converge but fail this screen. No equation, pressure sample, closure input or numerical tolerance was altered to force acceptance. [Pressure evidence and reproduction](validation/cavity-2d-admission-method.md).

A separate [developed disk-cavity module](axisymmetric-cavity.html) now solves the sharp-disk/Riabouchinsky-image inverse problem. Its off-grid accuracy gate has **NOT PASSED** at the recorded resolutions; trial values are diagnostic and experimental validation is **NOT PERFORMED**. [Complete refinement profiles](validation/axisymmetric-cavity-method.md).

## Run and reproduce

Serve the repository with `python -m http.server 8782 --bind 127.0.0.1` and open `/docs/hydrofoil-cavitation-lab/`. A worker computes the result and reports progress; Cancel terminates it. No paid service is used.

Checks (Node.js):

```
node validation/verify.cjs
node validation/test-smooth-closure.cjs
node validation/test-velocity-kutta.cjs
node validation/ui-smoke.cjs
node validation/test-cambered-section.cjs
node validation/axisymmetric-verify.cjs
node validation/cavity-2d-admission-test.cjs
node validation/axisymmetric-cavity-verify.cjs
node validation/nodal-cavity-ui-smoke.cjs
python validation/cambered-independent.py
```

Run these commands from this module's directory. Python requires NumPy. The first preserves the original analytic/fixed-A regression; the next two test the closure and TE conditions. UI smoke is a controller/DOM harness, **not** interactive browser acceptance. A separate browser run on 31 October 2026 checked the actual worker for NACA2412 and the sphere/prolate UI; see `validation/browser-0.3.0.json` for exact coverage. It does not imply native Firefox acceptance.

`python validation/plot_smooth_contact.py` regenerates the current figures from recorded results (NumPy/Matplotlib environment required; `--deps PATH` accepts a dependency directory). No reference data are fabricated.

## What is solved

The symmetric or cambered four-digit NACA section, angle of attack, cavity detachment and cavity length are inputs. The solver computes cavity geometry and `sigma = (qc/U)^2 - 1`. The required absolute pressure is `p_infinity = p_vapour + sigma*rho*U^2/2`. Ambient pressure is **not** an independently imposed constraint. Speed, density and chord change dimensional quantities; this gravity-free inverse potential-flow solution is dimensionless.

Cambered sections use the standard piecewise mean camber line and **normal** thickness offsets. Physical positive-x stations are inverted on the upper surface; the small leading-edge overhang is retained. The physical cavity gap uses the stored original upper surface at the same physical x. It never subtracts the symmetric thickness formula. The m=0 path retains the previous geometry and numerical solution exactly. Old numeric case files default to zero camber and remain readable.

At 640 boundary panels, fully wetted NACA2412/4412 at alpha0/4 degrees agree with an independent analytic-velocity Hess–Smith discretization to at most **0.001076 absolute CL** and **0.001681 all-panel Cp RMS**. The largest pointwise Cp discrepancy is about0.0262 at a TE-adjacent panel; every endpoint is retained. This is cross-discretization verification, not experimental or cavitating-flow validation. The raw first trial that failed a coarse-to-fine CL gate is retained; refinement to 640 met the unchanged gate. See [cambered-independent.json](validation/cambered-independent.json).

The historical NACA2412 smooth-contact case at alpha4, detachment0.01 and length0.40 converged numerically at 80/107/160 panels; these checks predate the added wetted-pressure screen and do not establish physical admission. NACA4412 at those same inputs is rejected because its cavity crosses the original foil; the negative gap remains in [cambered-section-verification.json](validation/cambered-section-verification.json). Profile availability is not a guarantee of an admitted closure branch.

The current GUI defaults to **smooth contact + velocity Kutta**. The API's omitted closure mode preserves the old fixed-A/Morino calculation. Case files without explicit mode/TE settings preserve that old physics; all imported cases need a fresh solve. Schema version 2 records both choices and the actual solved attenuation.

## Numerical formulation

The liquid perturbation potential satisfies Laplace's equation. The body contour is counterclockwise; normals point into the liquid. Constant source/doublet panels use analytic logarithmic/angle influence integrals:

`pi*phi(P) = integral(qn*lnR - phi*d(lnR)/dn) ds - integral_wake(Delta_phi*d(lnR)/dn) ds`.

Wetted panels impose `qn = -U_infinity dot n`. The cavity potential is integrated from tangential speed:

`phi(s) = phi_D - U_infinity dot (r-r_D) + qc*integral(g(sf) ds)`.

Before recovery, `g=1`. In the final lambda fraction, `g = 1-A*((sf-sT)/(sL-sT))^nu`; `sf` is original foil arclength. This is an algebraic pressure-recovery model, **not a resolved re-entrant jet**. The recovery segment is not the constant-vapour-pressure plateau.

For each shape and A, the current system has N+3 unknowns/rows: N wetted-potential/cavity-normal-derivative unknowns, phi_D, qc and an independent wake jump. The rows comprise N boundary integrals, the upstream cubic detachment anchor, integral height closure and a velocity Kutta condition. The last condition sums opposite-oriented tangential velocities at the two TE-adjacent collocation points, using five-point derivatives of total potential. It is a finite-mesh approximation, not exact evaluation at a cusp. The old N+2 Morino potential-jump path remains selectable.

The cavity correction obeys `dh/ds=(U_infinity dot n + qn)/(qc*g)` and is reparameterized onto fixed x stations. End height closure is `integral((U_infinity dot n + qn)/g ds)=0`.

Smooth-contact mode adds A as an unknown and the physical-gap equation `h_x(end)=0`. A safeguarded bracketed search uses a three-node endpoint derivative; an independent five-node derivative and the actual endpoint panel turning angle are also reported. Inner tolerances are tightened to at most 1e-7 normal velocity and 1e-8 shape correction. This is an **additional closure-selection assumption**; the thesis's A and nu were arbitrary model constants. It is not claimed to reproduce PCPAN or establish physical uniqueness.

Pressure comes from derivatives of the solved total potential, with separate stencils in wet/cavity regions. The imposed cavity Cp target is plotted separately. No Cp, negative gap or endpoint sample is clipped or replaced. Foil-intersecting branches, exhausted searches and invalid settings remain rejected; their traces are retained.

## What the repair achieved

For the default NACA0012, alpha4deg, detachment0.01, l/c0.40 case:

- Endpoint panel angle decreases 1.416,1.081,0.730,0.551,0.369 degrees at N=80,107,160,213,320. Fixed-A/velocity-Kutta angles instead grow from about28 to76 degrees.
- Equivalent-contour CL is 0.50133,0.50164,0.50155,0.50159,0.50187 on those meshes. Default mesh107 runs in about one second on the development machine; timings vary.
- On the identical 213-panel contour, independent Hess-Smith CL is0.50633 versus0.50159. The difference is0.00474 (~0.94% of that reference), compared with ~6.4% for the previous Morino/C1 comparison. All-cavity direct-speed-target RMS improves to0.00664U. This is a **prescribed-contour diagnostic**, not a complete cavitating free-boundary validation.
- Exact fully wetted Joukowski alpha4deg: at640panels, lift absolute error0.000388, all-panel CpRMS0.000289, maximum all-panel Cp error0.000998. Endpoint samples are retained. This verifies the velocity condition in noncavitating flow.

Detailed actual results: [endpoint mesh](validation/smooth-contact-verification.json), [analytic TE test](validation/velocity-kutta-analytic.json), [independent contour](validation/independent-cavity-vk-check.json), [13-case domain sweep](validation/c1-domain-vk-sweep.json). The current107-panel sweep admits10 cases and rejects3 (thickness.15/.18 and alpha2deg); this is a sampled domain, not a guarantee over all input combinations.

## Independent validation gate: NOT PASSED

A separate Hess-Smith free-boundary solve converged its equations but reached a negative-gap branch. It is rejected; no physical validation is claimed. See [raw failed attempt](validation/independent-cavity-vk-free.json). The earlier Acosta flat-plate asymptotic probes also remain [NOT PASSED](validation/flatplate-limit.json). A finite-thickness foil with recovery is not a matched zero-thickness sharp-leading-edge flat-plate reference.

Experimental cavitation validation has not been performed. Cavity lift/moment remain exploratory; combined-contour pressure drag is not physical cavitation/profile drag. Do not use these loads as validated structural inputs. A matched experimental reference and admitted independent free-boundary benchmark are required before claiming cavity accuracy.

Excluded: viscosity, cloud shedding, re-entrant jet dynamics, collapse/erosion, free water surface, compressibility, full3D cavities and structural coupling. No change to the published wing physics is made by this module.

## Primary sources

- Kinnas & Fine(1993), nonlinear partially cavitating hydrofoils: <https://doi.org/10.1017/S0022112093002071>.
- Kinnas(2010), chapter 9: <https://cavity.caee.utexas.edu/kinnas/COURSES/bem/kinnas_ch09.pdf>.
- Krishnaswamy thesis(2000/2001), velocity Kutta section2.3 and recovery closure chapter3: <https://backend.orbit.dtu.dk/ws/portalfiles/portal/5446239/Padma.pdf>.
- Nouroozi, Pasandidehfard & Djavareshkian(2016), simple/re-entrant closure comparison, **not implemented here**: <https://doi.org/10.1155/2016/1593849>.
- Acosta(1955), sharp-leading-edge flat-plate reference: <https://authors.library.caltech.edu/records/p5ya1-44321>.

The implementation is original; it is not represented as an authors' released code. No paper PDF is redistributed.
