# Trabajo con GitHub en UR GO

Guía operativa para desarrollar este repositorio (a mano o con sesiones de Claude Code) sin perder trabajo y con calidad revisable.
Complementa a [CONTRIBUTING.md](../CONTRIBUTING.md) (resumen en inglés) y a [security.md](security.md).

## 1. Estado actual del repositorio (verificado)
| Dato | Valor |
|---|---|
| Repositorio | `jgpazvega-ae/UR-GO` |
| Propietario | **Cuenta de usuario personal** (no una organización) |
| Visibilidad | **Público** |
| Rama estable | `main` (hoy **sin protección**) |
| Merge | squash permitido; "borrar rama al fusionar" desactivado |

> **Público significa que cualquiera puede leer todo el historial.** Antes de subir cualquier cosa, aplica la sección 7. Si el código pasa a ser trabajo de tu empresa, confirma con ella su política de propiedad intelectual y de repositorios antes de seguir publicándolo en una cuenta personal.

## 2. Modelo de ramas
- `main` siempre debe compilar y pasar `npm test`. **No se hace commit directo a `main`**: se entra por Pull Request.
- Una rama por tema, de vida corta, creada desde `main` actualizado:

| Prefijo | Uso | Ejemplo |
|---|---|---|
| `feat/` | funcionalidad nueva | `feat/active-error-parsing` |
| `fix/` | corrección de bug (con test de regresión) | `fix/rtde-reconnect` |
| `docs/` | solo documentación | `docs/installation-ps5` |
| `chore/` | build, CI, dependencias | `chore/ci-node-22` |
| `claude/` | ramas que crea Claude Code automáticamente | `claude/<tema>-<id>` |

- Una sesión de Claude Code **solo empuja a su rama designada**. Nunca a `main`.

## 3. Commits
- Mensaje en imperativo, primera línea ≤ 72 caracteres, y el *por qué* en el cuerpo. Ejemplo: `Fix RTDE handshake reset crash`.
- Un cambio lógico por commit; las pruebas van en el mismo commit que el código.
- No mezclar refactor y cambio de comportamiento.
- Los commits hechos con Claude Code incluyen su línea `Co-Authored-By`; no la quites.

## 4. Pull Requests
1. Empuja tu rama: `git push -u origin <rama>`.
2. Abre el PR contra `main` y rellena la plantilla (`.github/pull_request_template.md`). Enlaza el issue con `Closes #N`.
3. Espera a que el CI esté en verde (sección 6).
4. Fusiona con **Squash and merge** y borra la rama.
5. Actualiza tu copia local:
```bash
git checkout main && git pull --ff-only origin main
```
- Una sesión de Claude Code **no abre PR por su cuenta**: pídeselo explícitamente.
- Si pides vigilar un PR, Claude puede suscribirse a sus eventos (comentarios, CI) y corregir; nunca aprueba ni fusiona.

## 5. Continuar trabajo entre sesiones y entre cuentas (personal → corporativa)
Las sesiones de Claude Code en la nube corren en contenedores **efímeros**: lo que no está en un `git push` se pierde al cerrarse.

**Regla de oro: antes de cambiar de cuenta, dispositivo o sesión, empuja todo.**
```bash
git status -sb          # ¿hay cambios sin commit?
git push -u origin <rama>
```

**Al retomar, nunca concluyas que "el repo está vacío" sin sincronizar.** Una copia local puede estar desactualizada:
```bash
git fetch origin --prune
git branch -a -vv
git log --oneline --all -15
git merge --ff-only origin/main     # lleva tu rama al día sin conflictos
```
(Esto ocurrió realmente: la primera lectura de este repo mostró solo `README.md`; tras `git fetch` apareció todo el trabajo del PR #1.)

**Cuenta corporativa accediendo a un repo de cuenta personal.** Un repo personal solo es accesible desde otra cuenta si:
1. Añades la cuenta corporativa como colaborador: *Settings → Collaborators → Add people*, y
2. en claude.ai conectas GitHub con esa cuenta (*Settings → Connectors*) e instalas la app de Claude en el repo (https://github.com/apps/claude/installations/select_target).

Si la cuenta corporativa pertenece a una organización con políticas propias, puede que bloquee colaborar en repos personales: consulta con tu administrador antes de insistir. Alternativas: transferir el repo a una organización (*Settings → Danger Zone → Transfer*), o crear uno nuevo en la organización y empujar el historial (`git remote add corp <url>` + `git push corp --all`). Ambas requieren que confirmes la política de tu empresa.

## 6. Integración continua
`.github/workflows/ci.yml` corre en cada PR y en cada push a `main`:

| Job | Qué hace |
|---|---|
| `Core (TypeScript) build + tests` | `npm ci` + `npm test` (compila con `tsc` y ejecuta todas las pruebas) en Node 22 |
| `PolyScope 5 client (Maven, no SDK)` | `mvn test` con JDK 17 (el código compila con `--release 8`) |

**Lo que el CI NO valida** (ver `DEVELOPMENT_STATUS.md`): compilación de `.urcap` / `.urcapx`, imagen Docker, URSim y robot real, y la prueba opt-in contra Ollama real (`UR_GO_E2E_OLLAMA`). Un CI verde no certifica seguridad ni compatibilidad con hardware.

Para reproducir el CI en local: `./scripts/test/test.sh`.
El workflow no se ha ejecutado aún en GitHub Actions; sus comandos sí se probaron en local. Revisa la primera ejecución real y corrige si hace falta.

## 7. Qué NUNCA se sube (repo público)
- Tokens, contraseñas, claves API, `.env`, `config.json` con credenciales (usa `deployment/configuration/config.example.json`).
- IPs reales de robots, números de serie, nombres de cliente, programas `.urp`/`.script`/instalaciones de clientes, capturas con datos de planta.
- Datos locales: `.ur-go-data/` (historial, auditoría, base de conocimiento) está en `.gitignore`; no lo fuerces con `git add -f`.
- Manuales o PDF con copyright del fabricante: la base de conocimiento es local; no los commitees.
- Si subiste un secreto por error: **revócalo/rótalo primero**, y luego limpia el historial. Borrarlo en un commit nuevo no basta.

## 7b. Material con licencia de terceros (SDK de Universal Robots)
El SDK de PolyScope X (https://github.com/UniversalRobots/PolyScopeX_URCap_SDK) está bajo la *License Terms for SDKs* de Universal Robots: no lo copies a este repo (público), no subas su esquema `manifest-spec-*.json`, el SDK descomprimido, URSim ni lo generado a partir de plantillas del SDK. `.gitignore` bloquea los nombres habituales; nuestros scripts reciben la **ruta local** del SDK como argumento. Resumen y enlaces en `polyscopex/README.md`.

## 8. Configuración recomendada del repositorio (la hace el propietario)
Estos ajustes no se aplicaron automáticamente; requieren permisos de administrador. En *Settings*:
- **Branches → Add rule** para `main`: *Require a pull request before merging* (con 0 aprobaciones requeridas si trabajas solo: no puedes aprobar tu propio PR), *Require status checks* → `Core (TypeScript) build + tests` y `PolyScope 5 client (Maven, no SDK)` (los checks aparecen tras la primera ejecución del CI), *Block force pushes*, *Restrict deletions*.
- **General**: marcar *Automatically delete head branches*; dejar solo *Allow squash merging*.
- **Code security**: activar *Dependabot alerts*, *Secret scanning* y *Push protection*.
- Equivalente por línea de comandos de las dos primeras opciones de General:
```bash
gh api -X PATCH repos/jgpazvega-ae/UR-GO -F delete_branch_on_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false
```

## 9. Versiones y releases
- Versionado semántico en `package.json` (hoy `0.1.0`). Mientras no haya validación en robot real, mantén `0.x`.
- Para publicar: PR de "bump" → fusionar → `git tag -a vX.Y.Z -m "..." && git push origin vX.Y.Z` → *Releases → Draft a new release* con notas basadas en `DEVELOPMENT_STATUS.md` (incluye qué está sin validar).

## 10. Checklist rápida antes de abrir un PR
- [ ] `npm test` en verde (y `mvn -f polyscope5/pom.xml test` si tocaste Java)
- [ ] Prueba nueva para el comportamiento nuevo; prueba de regresión para cada bug
- [ ] Nada que mueva el robot ni escriba en el controlador (modo solo-lectura)
- [ ] `DEVELOPMENT_STATUS.md` y `docs/` actualizados; limitaciones declaradas con honestidad
- [ ] Sin secretos ni datos de planta (sección 7)
