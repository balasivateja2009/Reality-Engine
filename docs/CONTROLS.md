# Reality Engine controls

## Immersive browser campus

| Input | Action |
|---|---|
| Enter campus | Start on the path to the laboratory |
| WASD, Shift, Space | Walk, sprint and jump |
| Mouse look or left-drag | Look around |
| F, Q/E | Toggle flight and change altitude |
| Esc | Release captured mouse or close scientific tools |
| Left click | Inspect an apparatus |
| Right-click drag, or G to grab and release | Reposition a movable, unconstrained object horizontally |
| R near a marked station | Open that station in the shared world |
| B aimed at the lab floor | Preview and place a box component, optionally under the selected parent |

Use **Experiment** to run solver playback, change gravity, trace rays, or read instruments. **Assistant** sends instructions and the selected entity to the backend's offline planner. **World** handles saved worlds, undo/redo, and video tracking with optional metric calibration.

For model-backed generation, select the configured provider in **Assistant** and choose **Plan with model**. Expand **Review exact commands**, then choose **Apply reviewed plan**. Alternatively, paste a composition edit into **Import a structured assembly**. **Inspect** can detach an entity from its parent or translate a selected assembly and its descendants.

Use **Test connection** to populate the Model ID suggestions. Ollama uses a local address and an installed model. For OpenAI, use the optional key field or server environment and authorize each hosted planning request. **Revise from last result** sends validation errors or a compact solver report to the selected provider for a fresh review.

Run a named mechanism from **Experiment** and use **Focus apparatus** after the solve. **Inspect** can compare observed height samples against the current playback. **World** can import calibrated reconstruction JSON and a registration transform.

### Scientific Studies

Open **Studies**, choose an operation, enter the inputs and select **Run study**. Select an apparatus in the viewport first to link the study to it. **World study history** opens recorded runs. Results can export JSON and, where rows have defined columns, CSV. Mechanical runs can play in the viewport. Optical rays and charged-particle paths can be drawn over the world.

To convert a real spring test, provide extension and force pairs, the load mass, the unloaded length, and a world-space anchor. Use **Review editable assembly** to examine and apply the generated apparatus. The conversion fits linear stiffness and reports load offset separately.

For stereo reconstruction, supply two rectified images and calibration for their exact pixel dimensions. After the solve, supply the camera-to-world origin and rotation to review placement. For video, use **Video tracking** and select a local file. Pixel trajectories remain image-plane evidence until spatial registration is justified.

## Native Unreal

The Unreal bindings below describe the current source. Native runtime checks are pending.

| Input | Action |
|---|---|
| W, A, S, D and mouse | Move and look |
| Space, Shift, Ctrl | Jump, sprint, crouch |
| F, then Q or E | Toggle flight, descend or ascend |
| V | Toggle the first-person and offset inspection cameras |
| T | Teleport to a walkable surface under the crosshair |
| Left click | Select a scientific entity under the crosshair |
| Right click | Place an unconstrained movable selection on a nearby upward-facing surface |
| Tab or Esc | Toggle scientific tools and mouse cursor |
| P, ], O | Play or pause recorded simulation, step one recorded sample, toggle vectors and tracks |
| Ctrl+Z, Ctrl+Y | Undo or redo backend world changes |

The tools panel can run four seconds of deterministic mechanics, set signed vertical gravity in m/s², inspect selected apparatus and submit a natural-language instruction to the offline planner. Until a run supplies simulation samples, the inspector displays the selected entity’s position and mass. Use **Run mechanics** again after changing the world.

The save field accepts a world name. The status text shows the filename after a successful save. Open the world using that filename. If the name contains spaces or punctuation, use the normalized filename reported by the service. Saving an existing filename requires choosing a new name in the current Unreal UI.

The browser preview has its own startup and toolbar. It displays input hints for its keyboard and mouse controls.
