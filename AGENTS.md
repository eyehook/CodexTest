# CodexTest repository guidance

## Start here

This repository contains independent static browser/WebXR experiments for Meta Quest 3. The root `index.html` is the project directory; projects are served from `projects/<name>/`.

Read this file, inspect `git status`, then read the target project's handoff and relevant modules before editing. Read root `README.md` when working on repository setup or the project directory. Focus on the selected project; read other projects only when a shared dependency or cross-project change requires it. Current code and Git state take precedence over documentation snapshots.

## Project handoffs

| Project | Start here | Source/build overview |
| --- | --- | --- |
| Air Club / Air Hockey | [Handoff](projects/airhockey/HANDOFF.md) | Buildless `projects/airhockey/`; single-player room-scale air hockey |
| Nacre | [Handoff](projects/viz/HANDOFF.md) | Buildless `projects/viz/`; seeded audiovisual chamber |
| The Hike | [Handoff](projects/hike/HANDOFF.md) | Buildless `projects/hike/`; procedural massif, carved trail and a single snapped terrain grid |
| Mount Snow | [Handoff](projects/ski/HANDOFF.md) | Buildless `projects/ski/`; real-world elevation and adaptive terrain |
| Secret Garden | [Handoff](projects/secretGarden/HANDOFF.md) | Buildless `projects/secretGarden/`; deterministic procedural plants and animated growth |
| Scene Test | [Handoff](projects/sceneTest/HANDOFF.md) | Buildless `projects/sceneTest/`; interactive WebXR objects, materials and lighting lab |
| Clouds | [Handoff](projects/clouds/HANDOFF.md) | Buildless `projects/clouds/`; per-eye depth-aware ray marching |
| Weather / Snow and Rain | [Handoff](projects/weather/HANDOFF.md) | Buildless `projects/weather/`; shared Three.js vendor bundle |
| Forest / Endless Grove | [Handoff](projects/forest/HANDOFF.md) | Buildless `projects/forest/`; uses shared Three.js |
| Racer | [Handoff](projects/racer/HANDOFF.md) | Buildless `projects/racer/`; editable modules in `src/racer/` |
| Swarm 3D | [Handoff](projects/swarm/HANDOFF.md) | Buildless `projects/swarm/`; editable modules in `src/` |
| Surface | [Handoff](projects/surface/HANDOFF.md) | Buildless `projects/surface/` |
| Terrain | [Handoff](projects/terrain/HANDOFF.md) | Buildless `projects/terrain/`; editable modules in `src/terrain/` |
| Fishing | [Handoff](projects/fishing/HANDOFF.md) | Buildless `projects/fishing/`; editable modules in `src/fishing/` |
| Chess | [Handoff](projects/chess/HANDOFF.md) | Buildless `projects/chess/src/`; editable assets in `assets/chess/` |
| Space Race | [Handoff](projects/spacerace/HANDOFF.md) | Buildless `projects/spacerace/` |

Keep detailed behavior, architecture, controls, asset workflows and project validation in each handoff and its linked documents. Update the relevant handoff as changes are made. Maintain handoffs as compact current-state guides: update sections in place rather than appending changelogs. Keep detailed history in Git and specialized workflows in linked documents. Keep this root file limited to shared guidance and project routing.

## Shared functionality

Before implementing locomotion, controller input/pointers, XR frame/session handling, performance reporting or desktop/VR UI controls, check [shared modules](shared/README.md) and reuse or extend the existing helpers. First-party modules live in `shared/xr/`, `shared/performance/` and `shared/ui/`; third-party dependencies live in `shared/vendor/`. Keep module interfaces, usage rules and current consumers in that shared README; keep project-specific controls, tuning, interaction policies and validation in project handoffs. Use one control definition and step size for desktop and VR; existing VR increments take precedence when migrating differing desktop steps. Update the consumer list and affected handoffs when migrating a project. Terrain and Fishing are separate branches of the same project; similarities between them alone are not a reason to extract shared code.

Shared regression tests live in `tests/shared/` (`npm run test:shared`) and are included in the full root suite. For shared runtime edits, run that suite plus affected consumer checks, including Cloud tests when Clouds is affected. Documentation-only edits follow the link/content checks below.

## XR coordinate-space pitfall

Player movement/rotation and positional audio have both encountered reference-space versus world-space mistakes. Anticipate this when changing locomotion, teleport, head/controller tracking, camera-derived effects or audio listeners:

- WebXR viewer/controller poses are relative to the selected XR reference space. Combine them with the current player rig world transform exactly once before comparing with world-space objects. For an unscaled rig, head world position is `rig.matrixWorld * headLocalPosition`; head world orientation is `rigWorldQuaternion * headLocalQuaternion`. Include physical head offset, rig yaw and configured height offset.
- Do not assume `renderer.xr.getCamera().getWorldPosition()` / `getWorldQuaternion()` provides the desired player world pose. Three.js's internal XR camera is unparented and its world matrix is managed by the XR renderer; ordinary Object3D world-update methods can overwrite that matrix without the rig transform. Its render-time update can also lag application work. Prefer the current frame's viewer pose composed with the rig for gameplay and audio; use the normal camera world pose for desktop.
- Update dependent world poses after that frame's movement, snap/smooth turning, containment and teleport actions. Do not use a pose captured before the rig moved or apply rig transforms twice. Use one consistent coordinate space for listener and sound sources, ray targets and destinations.
- WebXR orientation values are plain `{x,y,z,w}` objects. Copy their components into a Three.js Quaternion before quaternion multiplication; do not pass them directly to methods that expect Three.js Quaternion internals.
- Validate translated/rotated rigs, nonzero physical head offset, height offset, head rotation and same-frame teleport, plus the desktop fallback. Automated transform checks help catch regressions; headset checks are still required for spatial alignment and audio direction. Secret Garden's `updateAudioListenerPose` in `projects/secretGarden/bee-audio.mjs` and its tests illustrate this approach.

## Repository and publishing

- Checkout: `/Users/mm/Documents/GitHub/CodexTest`; public remote: https://github.com/eyehook/CodexTest.
- Development/publishing branch: `main`; live directory: https://eyehook.github.io/CodexTest/.
- GitHub Pages publishes `main`, `/(root)`, with HTTPS. Pushing to main triggers publication.
- Implement locally, validate, let the user test on Quest, then commit/push when requested. A prior release authorization does not authorize later publication. Report whether work is local, committed or pushed.
- Before committing, review the diff and preserve unrelated user work. Existing Chess `.blend1` and `.blend2.blend` backups are unrelated and must remain excluded unless the user specifically requests them.
- Keep generated static outputs with their corresponding source for projects using a build, because Pages serves the repository root.
- Shared Three.js r180 lives in `shared/vendor/three-r180/`, with supporting modules in `addons/`; keep core/addon versions and MIT notices together. Swarm uses the same shared Three.js and native HTML tuning controls; see [shared dependencies](shared/README.md).
- Bundle runtime assets locally and use relative URLs for the `/CodexTest/` prefix. Preserve `.nojekyll`, vendor licenses and project-specific notices.
- When creating a project, first inspect a comparable existing project and follow its conventions. Prefer a buildless project under `projects/<name>/` unless the task warrants another approach. Provide an `index.html`, a root index card and an entry in the project table above. Create a concise handoff covering current behavior, controls, architecture, preview/testing instructions and known limitations. Reuse shared modules and document new shared functionality and its consumers in `shared/README.md`.
- Keep implementation details out of user-facing controls unless they help the player make a meaningful choice.

## Release checklist

1. Review Git status and the scoped diff; exclude unrelated work and backups.
2. Update the project's handoff with final behavior, settings, validation and pending work. Include changed source/assets and required static build outputs together.
3. Before every push, run the complete root test suite plus affected project checks not included in it and required build checks. This includes documentation-only pushes. Check documentation content/links when relevant and run `git diff --check`.
4. Publish only with current user authorization. Stage named files, commit and push; verify the push and report the commit. Never check GitHub Pages or its deployment status; the user verifies deployment manually. Report the push without claiming deployment was verified.

## Local preview and Quest testing

From the repository root, use `python3 -m http.server 8080 --bind 127.0.0.1` for desktop preview. Open `/` for the directory or `/projects/<name>/` for one project.

For Quest, double-click `Start-VR.command` in the repository root (`/Users/mm/Documents/GitHub/CodexTest/Start-VR.command`) with a USB-connected, authorized headset. It serves this checkout on loopback port 8080 and uses Meta Quest Developer Hub's ADB to reverse-forward that port. Keep its terminal and USB connection active; rerun after reconnecting. An old server may need stopping first. The launcher serves its containing directory, so keep it in the repository root when moving the checkout.

`Start-VR.command` uses the reusable JSON capture receiver in `tools/vr_server.py`.
Projects can POST JSON to `/__debug/captures/<project>`; files are saved locally
under the Git-ignored `.captures/<project>/` directory for Codex analysis. Reuse
this endpoint for capture exports instead of adding project-specific servers.
See [local VR server and capture contract](tools/vr-server.md) for discovery,
client examples, limits, failure handling and focused server checks. Stop older
static servers before restarting the launcher to enable uploads.

Original experiments in `/Users/mm/Documents/Codex/Quest` are backups; edit this GitHub checkout. WebXR needs HTTPS or a trusted localhost context. When stale browser caches affect testing, advance the entry/import/asset query versions for the changed project.

## Validation and performance

Use root `package.json` as the authoritative script list. During iteration, keep testing small and focused on the changed behavior. Before every push, run the complete root `npm test` / `pnpm test` suite, including for documentation-only pushes, plus affected project tests and required build checks not covered by that suite. For shared runtime, dependency, tooling or cross-project edits, run the full root suite before finishing local validation even when no push is requested, and check affected consumers. Check affected consumers of shared code even when the file lives inside one project's directory (for example, the shared Three.js vendor bundle). Documentation-only local edits need content/link checks and `git diff --check`, not runtime tests until a push is requested. Always run `git diff --check` for edits. Swarm has separate dependency-free Node tests; see its handoff. Use browser checks when relevant to visual or integration behavior that automated tests cannot establish.

If Node/npm is absent from PATH in the desktop environment, locate the bundled runtime with the workspace dependency tool and use its Node executable to run the package scripts/tests. Do not hardcode an app cache path into repository scripts.

Automated and desktop checks do not establish headset appearance, stereo correctness, controller mapping, comfort or sustained frame rate. State which checks actually ran and distinguish user headset feedback from formal benchmarks. Keep standalone Quest costs low: prefer shared geometry/instancing, reusable buffers, bounded updates, simple shaders and simple contact volumes; avoid unnecessary allocations, buffer uploads, draw calls, dynamic lights and expensive main-thread generation.

## Future CI

There is currently no repository CI workflow. If CI is introduced, use changed paths to select project tests/builds; documentation-only changes should run documentation checks. Shared runtime/dependency/tooling changes must run all affected projects (the full root suite when impacts are broad), including every shared-runtime consumer. Swarm's separate tests/browser checks must be included when its own or applicable shared inputs change. CI may select checks by changed paths; local validation still requires the full root suite before every push.

## Collaboration

Act on implementation requests and carry authorized work through to completion. Make routine reversible decisions without repeatedly requesting confirmation. Preserve unrelated changes and stay within the requested scope. Keep progress updates and final reports concise, explain material uncertainties and validation limits, and clearly report whether changes are local, committed or pushed.
