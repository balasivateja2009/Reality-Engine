# Reality Engine submission

## Project description

Reality Engine is an interactive scientific workspace for constructing virtual physical systems, reconstructing supported geometry and motion from evidence, and testing models against measurements. A shared Python engine owns the world, equations, solvers and evidence. Users and connected language models work through the same validated operations. An assistant prepares an editable draft that a user can inspect and apply.

The browser release supports parametric assemblies, circuits, mechanical and optical experiments, mathematical and quantum visualizations, calibrated sparse reconstruction, video playback and uncertainty-aware investigations. Generated evidence and independent ground truth make its acceptance tests reproducible. Complex autonomous construction, dense reconstruction and unrestricted scientific discovery remain development objectives. Native Unreal source is included. Windows Application Control blocks native verification on this machine.

## Demonstration sequence

1. Open Personal World and use **World → Add component** to create a cylinder and a bracket. Select the bracket, use **Connections → Attach to assembly**, then move or rotate the assembly.
2. Open an editable electrical or optical example. Run its experiment, operate an available circuit control, or move an optical component and retrace the rays. The browser verification also covers a mounted resistor with temperature-dependent current.
3. Attach the three generated view images and choose **Reconstruct calibrated views**. Load `calibration.json`, place the points, move the result, open **Properties** and inspect its sampled extents and source images. Save the world, create a new empty world, then reopen the saved reconstruction.
4. Attach `sensor.csv`. Choose **Compare predictions**, enter the documented decay and linear candidates, and review the held-out fit or fixed prediction comparison. Attach the video to demonstrate recorded planar motion in the same world.
5. In a new Personal World, place a mobile sphere, set restitution in **Properties**, and add a ground plane below it. Run and scrub **Solid contact**. Save and reopen to reproduce the run. Install the optional physics requirements first.
6. Attach a uniformly sampled sensor CSV and use **Discover dynamics** to review a learned scalar rate and held-out error. Use two intrinsically calibrated photos and a measured baseline to reconstruct sparse geometry with recovered camera pose.

Use the [evidence guide](INTEGRATION_EVIDENCE.md) for the exact inputs. The demonstration uses actual solvers and evidence. A live model is optional for the manual sequence and requires a compatible local or explicitly configured hosted provider.
