# Security policy

UR GO talks to industrial robots. It is **read-only by default**; an optional, opt-in guarded mode can only create NEW files on the controller
through the URCap (never overwrite/rename/delete, never safety configuration, never robot commands). Treat any way around those limits as a vulnerability. Please report vulnerabilities **privately** through GitHub:
**Security → Report a vulnerability** (<https://github.com/jgpazvega-ae/UR-GO/security/advisories/new>). Do not open a public issue.

Never post robot IP addresses, serial numbers, tokens or customer program files in issues or pull requests.
Design constraints and the threat model are in [docs/security.md](docs/security.md).
