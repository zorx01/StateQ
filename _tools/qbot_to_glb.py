"""QBot Mini URDF meshes (.dae, z-up, metres) -> Draco GLB, y-up. Parts posed as in qbot_mini.urdf.xacro, merged by
colour and decimated; each wheel stays its own mesh (wheel_left / wheel_right) so the page can spin it.
Usage: qbot_to_glb.py <qbot_mini_description/meshes> <out.glb>"""
import sys, numpy as np, trimesh, fast_simplification
from gltf_draco import write_glb

def lin(c):  # sRGB 0..255 -> linear 0..1 (as in drone_materials.py)
    c /= 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

def pbr(color, metal, rough):
    return {'pbrMetallicRoughness': {'baseColorFactor': [*color, 1], 'metallicFactor': metal, 'roughnessFactor': rough}}
M, out = sys.argv[1], sys.argv[2]

def T(xyz, rpy):
    r, p, y = rpy
    cx, sx, cy, sy, cz, sz = np.cos(r), np.sin(r), np.cos(p), np.sin(p), np.cos(y), np.sin(y)
    m = np.eye(4)
    m[:3, :3] = [[cz * cy, cz * sy * sx - sz * cx, cz * sy * cx + sz * sx],
                 [sz * cy, sz * sy * sx + cz * cx, sz * sy * cx - cz * sx],
                 [-sy, cy * sx, cy * cx]]
    m[:3, 3] = xyz; return m

H = -np.pi / 2
WR, WX, WY, WZ = 0.0325, -0.0499, 0.1188, 0.0178          # wheel radius / axle pose (URDF properties)
FOOT = T((0, 0, WR - WZ), (0, 0, 0))                       # base_footprint -> base_link: floor at z = 0
PARTS = [('bases/qbot_mini_base.dae', T((0, 0, 0), (0, 0, 0)), 'body'),
         ('parts/gb37_motor_left.dae', T((-0.049918, 0.101867, 0.024840), (H, 0, 0)), 'body'),
         ('parts/gb37_motor_right.dae', T((-0.049918, -0.101133, 0.024840), (H, 0, 0)), 'body'),
         ('parts/rpi5_plate.dae', T((0.038570, 0.016181, 0.004340), (0, 0, np.pi / 2)), 'body'),
         ('parts/rpi5.dae', T((0.038570, 0.016181, 0.010590), (0, 0, np.pi)), 'body'),
         ('parts/rovercore.dae', T((-0.121418, 0.051367, 0.005340), (0, 0, 0)), 'body'),
         ('parts/lidar_mount.dae', T((0.000082, 0.000367, 0.000340), (0, 0, 0)), 'body'),
         ('sensors/ydlidar_tmini_pro.dae', T((0.075082, 0.000367, 0.061340), (0, 0, 0)), 'body'),
         ('sensors/stereo_camera.dae', T((0.098080, 0.000445, 0.031340), (-H, 0, -H)), 'body'),
         ('wheels/left_tire.dae', T((WX, WY, WZ), (H, 0, 0)) @ T((-0.005290, 0.028482, -0.013270), (np.pi, 0, 0)), 'wheel_left'),
         ('wheels/right_tire.dae', T((WX, -WY, WZ), (H, 0, 0)) @ T((-0.025193, -0.014444, 0.013304), (0, 0, -0.868341)), 'wheel_right')]

# CAD colour -> (web colour, metal, rough). 160-grey is Fusion's default "no material" on printed parts: show it as
# dark-grey PLA. The CAD tyres are white-ish hubs + dark rubber.
def style(c):
    if c == (160, 160, 160): return (58, 60, 64), 0, .6
    if c == (25, 25, 25): return (30, 31, 34), 0, .5
    if c == (243, 203, 124): return c, .9, .3               # brass motor terminals
    if c == (246, 246, 243): return (214, 216, 218), 0, .45  # white printed hubs / motor caps
    if c == (39, 39, 39) or c == (63, 63, 63): return (22, 22, 22), 0, .85
    return c, 0.05, .55

groups = {}
for f, pose, node in PARTS:
    s = trimesh.load(f'{M}/{f}', force='scene')
    for n in s.graph.nodes_geometry:
        Tn, g = s.graph[n]; m = s.geometry[g]
        c = tuple(int(x) for x in m.visual.material.main_color[:3])
        v, fc = trimesh.transform_points(m.vertices, FOOT @ pose @ Tn), np.asarray(m.faces)
        # Only the dense PCB models are worth thinning; plates and the chassis tear when decimated.
        if f.startswith(('parts/rpi5.', 'parts/rovercore')) and len(fc) > 2000:
            v, fc = fast_simplification.simplify(v.astype(np.float32), fc.astype(np.int32), 0.75)
        groups.setdefault((node, style(c)), []).append((v, fc))

prims = []
for (node, (col, metal, rough)), parts in groups.items():
    vs, fs, off = [], [], 0
    for v, f in parts: vs.append(v); fs.append(f + off); off += len(v)
    v, f = np.vstack(vs), np.vstack(fs)
    tm = trimesh.Trimesh(np.c_[v[:, 0], v[:, 2], -v[:, 1]], f, process=True)   # ROS z-up -> glTF y-up
    tm = trimesh.graph.smooth_shade(tm, angle=np.radians(30))  # split at hard CAD edges, smooth the rest
    prims.append(dict(name=node, v=tm.vertices, f=tm.faces, n=tm.vertex_normals,
                      material=pbr([lin(float(x)) for x in col], metal, rough)))
print(out, sum(len(p['f']) for p in prims), 'faces', write_glb(out, prims), 'bytes')
