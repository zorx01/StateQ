# StateQ website asset tools

Scripts that built the 3D assets in `assets/`. The folder name starts with `_`, so GitHub Pages (Jekyll) does not publish it.
Keep it that way: do not add a `.nojekyll` file to the repo root, or these scripts become public.
Python deps: `numpy scipy trimesh fast-simplification DracoPy Pillow` (a venv works best).

| Asset | Steps |
|---|---|
| `assets/data/cave.points.gz`, `cave.json`, `cave_path*.bin` | `export_cloud.py <run_dir> <out> 0.11` (uses `~/qnav/scripts/fuse_point_cloud.py`), then `pack_cloud.py <out> <out>` |
| `assets/models/drone.glb` | `obj_bodies.py "drone 1.obj" bodies.pkl` → `bodies_to_glb.py bodies.pkl drone3.glb 0` → `drone_normals.py drone3.glb drone.glb` → `drone_materials.py drone.glb drone.glb` |

Source run for the cloud: `~/workspace/logging/offline_capture/runs/super_20261007_185820`.
The drone STEP file is in `~/Desktop/drone-cad/`.

| Asset | Steps |
|---|---|
| `assets/models/rover.glb` | `qbot_to_glb.py ~/qbot_mini_ws/src/qbot_mini/qbot_mini_description/meshes rover.glb` (part poses copied from `qbot_mini.urdf.xacro`; update them if the URDF changes) |
| `assets/products/*.webp` | Screenshots of the page's 3D viewers on a transparent background (headless Chromium, reduced motion), 960×720 |
