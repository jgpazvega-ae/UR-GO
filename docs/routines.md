# Routines (templates) and error correction

## Flow
`describe or fill the form → (teach points) → preview → proposal → human approval (APPROVE <id>) → export files → YOU load it in PolyScope, after URSim and reduced-speed tests`.
UR GO never sends the program to the robot and never starts motion.

## API (all advisory)
| Endpoint | Purpose |
|---|---|
| `GET /api/routines/templates` | Template catalogue with parameter definitions |
| `POST /api/routines/compile` `{templateId, params}` | Validate + generate (422 with errors if invalid) |
| `POST /api/routines/propose` | Same, stored as a proposal |
| `POST /api/routines/from-text` `{text}` | The model fills parameters; invented poses/values are dropped; missing parameters are listed |
| `GET/POST/DELETE /api/taught` | Capture / list / delete named points from the live pose (read-only) |
| `GET /api/program/errors` | Static findings for the imported program |
| `POST /api/program/fix` | Proposal with only the mechanical fixes |

## Safety limits (defaults, `core/routines/types.ts`)
Linear speed ≤ 0.25 m/s, acceleration ≤ 0.6 m/s²; payload ≤ rated payload of the model; every target within the model's reach (UR3e 0.5 m … UR20 1.75 m) and optional workspace box. Values above the limits are clamped and reported.

## Adding a template
1. Add a `RoutineTemplate` in `core/routines/templates.ts` (parameters with types/limits + `build`).
2. Use `c.movel`, `c.cv`, `c.ca` so speeds are clamped; never emit power, safety, Dashboard or RTDE-write commands.
3. Add tests in `core/routines/routines.test.ts`; the compiler already self-checks the output.
4. Document unverified assumptions in `warnings`. Validate in URSim before calling it done.
