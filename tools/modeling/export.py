"""用 Blender 后台生成青釉茶席、海湾收音机、暮港提灯或灯罩通风环。

各模型的坐标和长度使用米，工程的显示单位为毫米。命令示例见 README.md。
"""

import argparse
import math
import os
import shutil
import sys
import tempfile
from math import cos, pi, radians, sin
from pathlib import Path

try:
    import bmesh
    import bpy
    from mathutils import Matrix, Vector
except ImportError as error:
    raise SystemExit("请用 Blender 的 --background --factory-startup --python 运行此脚本。") from error


def point(obj, pt):
    obj.rotation_euler = (Vector(pt) - obj.location).to_track_quat('-Z', 'Y').to_euler()


def newobj(n, d, coll):
    ob = bpy.data.objects.new(n, d)
    coll.objects.link(ob)
    return ob


def group(n):
    c = bpy.data.collections.new(n)
    bpy.context.scene.collection.children.link(c)
    return c


def rgb(x):
    def lin(c):
        return c / 12.92 if c < 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return tuple(lin(int(x[i:i + 2], 16) / 255) for i in (0, 2, 4))


def material(name, color, metal=0, rough=0.36, emit=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.diffuse_color = (*rgb(color), 1)
    bs = mat.node_tree.nodes.get('Principled BSDF')
    bs.inputs['Base Color'].default_value = mat.diffuse_color
    bs.inputs['Metallic'].default_value = metal
    bs.inputs['Roughness'].default_value = rough
    if emit:
        bs.inputs['Emission Color'].default_value = mat.diffuse_color
        bs.inputs['Emission Strength'].default_value = emit
    return mat


def look(c, pt):
    v = c.data
    v.clip_start = max(1e-06, v.ortho_scale * 6e-05)
    v.clip_end = v.ortho_scale * 1000
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            s = area.spaces.active
            s.clip_start = v.clip_start
            s.clip_end = v.clip_end
            s.shading.color_type = 'MATERIAL'
            s.shading.show_cavity = True
            s.shading.light = 'STUDIO'
            s.overlay.show_extras = False
            s.overlay.show_relationship_lines = False
            s.overlay.show_floor = False
            s.overlay.show_axis_x = False
            s.overlay.show_axis_y = False
            region = s.region_3d
            region.view_location = pt
            region.view_rotation = c.rotation_euler.to_quaternion()
            region.view_distance = v.ortho_scale * 0.76
            region.view_perspective = 'ORTHO'


def setup(stage, center, span, floor, view, bg, scale, ambient):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.max_bounces = 5
    sc.cycles.transparent_max_bounces = 5
    sc.cycles.use_denoising = True
    sc.cycles.samples = 48
    sc.render.resolution_percentage = 100
    sc.render.resolution_x = 1440
    sc.render.resolution_y = 1152
    sc.render.image_settings.file_format = 'PNG'
    sc.render.film_transparent = False
    sc.view_settings.view_transform = 'AgX'
    sc.view_settings.look = 'AgX - Medium High Contrast'
    world = bpy.data.worlds.new('顶光')
    world.use_nodes = True
    sc.world = world
    world.node_tree.nodes['Background'].inputs[0].default_value = (0.82, 0.89, 1, 1)
    world.node_tree.nodes['Background'].inputs[1].default_value = ambient
    center = Vector(center)
    cam = newobj('工作室 · 正片', bpy.data.cameras.new('工作室相机'), stage)
    cam.location = center + Vector(view).normalized() * span * 3.8
    point(cam, center)
    cam.data.type = 'ORTHO'
    cam.data.ortho_scale = span * scale
    sc.camera = cam
    me = bpy.data.meshes.new('无缝背景')
    s = span * 120
    me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    me.update()
    pl = newobj('柔影地面', me, stage)
    pl.location = (center.x, center.y, floor)
    me.materials.append(material('背景 · ' + bg, bg, 0, 0.77))
    pl.hide_select = True
    pl.hide_set(True)

    def area(n, offset, energy, size, color):
        d = bpy.data.lights.new(n, 'AREA')
        d.energy = energy * span ** 2
        d.shape = 'DISK'
        d.size = size * span
        d.color = color
        o = newobj(n, d, stage)
        o.location = center + Vector(offset) * span
        point(o, center)

    area('01 主光', (-1.35, -1.6, 2.35), 91, 1.5, (1, 0.87, 0.71))
    area('02 柔光', (1.8, -0.85, 0.92), 47, 1.45, (0.68, 0.86, 1))
    area('03 轮廓光', (0.1, 1.2, 1.8), 119, 1.1, (1, 0.97, 0.87))
    look(cam, center)


collection = None


def into(name):
    global collection
    collection = group(name)


def assign(ob, n, loc, mat):
    ob.name = n
    for col in list(ob.users_collection):
        col.objects.unlink(ob)
    collection.objects.link(ob)
    ob.location = loc
    if mat:
        ob.data.materials.append(mat)
    return ob


def soften(o, b, segments=3):
    if b:
        m = o.modifiers.new('微圆角 · 边缘高光', 'BEVEL')
        m.width = b
        m.segments = segments
        m.limit_method = 'ANGLE'
        m.angle_limit = radians(28)
        m.harden_normals = True
        m = o.modifiers.new('面加权法线', 'WEIGHTED_NORMAL')
        m.keep_sharp = True
    return o


def box(n, loc, dim, mat, b=0, seg=4):
    bpy.ops.mesh.primitive_cube_add(size=1)
    o = assign(bpy.context.object, n, loc, mat)
    o.data.transform(Matrix.Diagonal((*dim, 1)))
    o.data.update()
    return soften(o, b, seg)


def cyl(n, loc, r, h, mat, b=0.0006, axis='Z', count=72):
    bpy.ops.mesh.primitive_cylinder_add(vertices=count, radius=r, depth=h)
    o = assign(bpy.context.object, n, loc, mat)
    if axis == 'Y':
        o.rotation_euler.x = pi / 2
    if axis == 'X':
        o.rotation_euler.y = pi / 2
    for f in o.data.polygons:
        f.use_smooth = len(f.vertices) == 4
    return soften(o, b)


def tor(n, loc, rad, t, mat, axis='Z'):
    bpy.ops.mesh.primitive_torus_add(major_radius=rad, minor_radius=t, major_segments=80, minor_segments=12)
    o = assign(bpy.context.object, n, loc, mat)
    for f in o.data.polygons:
        f.use_smooth = True
    if axis == 'Y':
        o.rotation_euler.x = pi / 2
    if axis == 'X':
        o.rotation_euler.y = pi / 2
    return o


def orb(n, loc, dim, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=40, ring_count=24, radius=1)
    ob = assign(bpy.context.object, n, loc, mat)
    ob.data.transform(Matrix.Diagonal((*dim, 1)))
    for f in ob.data.polygons:
        f.use_smooth = True
    return ob


def lathe(n, loc, profile, mat, steps=80):
    me = bpy.data.meshes.new(n + ' · 母线')
    me.from_pydata([(x, 0, z) for x, z in profile], [(i, i + 1) for i in range(len(profile) - 1)], [])
    me.update()
    ob = newobj(n, me, collection)
    ob.location = loc
    me.materials.append(mat)
    m = ob.modifiers.new('旋转成形 · 编辑模式调整侧面轮廓', 'SCREW')
    m.axis = 'Z'
    m.angle = 2 * pi
    m.screw_offset = 0
    m.steps = steps
    m.render_steps = max(steps, 108)
    m.use_merge_vertices = True
    m.merge_threshold = 2e-05
    m.use_smooth_shade = True
    m.use_normal_calculate = True
    m.use_normal_flip = False
    bpy.context.view_layer.update()
    # 母线方向决定法线朝向，用有符号体积检查旋转曲面。
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg)
    bm = bmesh.new()
    bm.from_mesh(ev.data)
    if len(bm.faces) and bm.calc_volume(signed=True) < 0:
        m.use_normal_flip = True
    bm.free()
    return ob


def curve(n, pts, r, mt):
    cu = bpy.data.curves.new(n, 'CURVE')
    cu.dimensions = '3D'
    cu.resolution_u = 20
    cu.bevel_depth = r
    cu.bevel_resolution = 5
    cu.use_fill_caps = True
    sp = cu.splines.new('BEZIER')
    sp.bezier_points.add(len(pts) - 1)
    for q, p in zip(sp.bezier_points, pts):
        q.co = p
        q.handle_left_type = q.handle_right_type = 'AUTO'
    o = newobj(n, cu, collection)
    cu.materials.append(mt)
    return o


def linear(o, k, delta):
    m = o.modifiers.new('线性阵列 · 调整数量与间距', 'ARRAY')
    m.use_relative_offset = False
    m.use_constant_offset = True
    m.constant_offset_displace = delta
    m.count = k
    return o


def around(o, k, center):
    mat = o.matrix_basis.copy()
    o.data.transform(Matrix.Translation(-Vector(center)) @ mat)
    o.location = center
    o.rotation_euler = (0, 0, 0)
    o.scale = (1, 1, 1)
    pivot = newobj('轴心 · ' + o.name, None, collection)
    pivot.empty_display_type = 'PLAIN_AXES'
    pivot.empty_display_size = 0.007
    pivot.location = center
    pivot.rotation_euler.z = 2 * pi / k
    pivot.hide_render = True
    m = o.modifiers.new('环形阵列 · 轴心旋转 360/数量', 'ARRAY')
    m.count = k
    m.use_relative_offset = False
    m.use_constant_offset = False
    m.use_object_offset = True
    m.offset_object = pivot
    return o


def label(n, t, loc, sz, mat):
    d = bpy.data.curves.new(n, 'FONT')
    d.body = t
    d.size = sz
    d.align_x = 'CENTER'
    d.align_y = 'CENTER'
    d.extrude = 0.00013
    d.bevel_depth = 2.5e-05
    d.bevel_resolution = 2
    d.space_character = 1.12
    o = newobj(n, d, collection)
    o.location = loc
    o.rotation_euler.x = pi / 2
    d.materials.append(mat)
    return o


def tea():
    jade = material('碧青陶釉', '316661', 0.09, 0.24)
    clay = material('浅米瓷釉', 'f1dcbb', 0.015, 0.25)
    wood = material('胡桃木', '79452e', 0.015, 0.4)
    honey = material('竹材', 'bd8951', 0.09, 0.41)
    bronze = material('拉丝黄铜', 'cb9756', 0.76, 0.26)
    inside = material('注水孔', '221813', 0, 0.58)
    drink = material('琥珀茶汤', 'ac4e0b', 0.05, 0.135)
    darktea = material('红茶', '83331b', 0.06, 0.11)
    box('托盘厚底', (0, 0, 0.009), (0.406, 0.252, 0.018), wood, 0.0085, 6)
    box('托盘面', (0, 0, 0.0185), (0.391, 0.237, 0.0032), honey, 0.0013)
    linear(box('等距竹片', (-0.182, 0, 0.0203), (0.012, 0.224, 0.0016), honey, 0.00078), 27, (0.014, 0, 0))
    for i in [-1, 1]:
        box('托盘边 · 长', (0, i * 0.117, 0.024), (0.389, 0.008, 0.013), wood, 0.0038)
        box('托盘边 · 短', (i * 0.192, 0, 0.024), (0.008, 0.23, 0.013), wood, 0.0038)
        for j in [-1, 1]:
            cyl('角钉', (j * 0.185, i * 0.117, 0.0305), 0.0024, 0.00065, bronze, 0.00016, 'Z', 24)
    into('02 · 壶身与圆盖')
    x, y, z = (-0.047, 0.021, 0.0211)
    lathe(
        '青瓷壶 · 壶身轮廓',
        (x, y, z),
        [
            (0, 0),
            (0.042, 0),
            (0.047, 0.0018),
            (0.048, 0.005),
            (0.058, 0.009),
            (0.067, 0.018),
            (0.071, 0.03),
            (0.072, 0.043),
            (0.07, 0.056),
            (0.066, 0.067),
            (0.057, 0.078),
            (0.05, 0.082),
            (0.048, 0.086),
            (0.043, 0.0865),
            (0.042, 0.084),
            (0.042, 0.08),
            (0.05, 0.076),
            (0.059, 0.066),
            (0.065, 0.055),
            (0.067, 0.043),
            (0.066, 0.032),
            (0.062, 0.021),
            (0.054, 0.013),
            (0.041, 0.007),
            (0, 0.007),
        ],
        jade,
        108,
    )
    tor('壶身金线', (x, y, z + 0.073), 0.0619, 0.00072, bronze)
    tor('圈足', (x, y, z + 0.003), 0.0465, 0.0016, jade)
    lathe(
        '瓷盖 · 侧面轮廓',
        (x, y, z),
        [
            (0, 0.085),
            (0.046, 0.085),
            (0.05, 0.086),
            (0.0508, 0.088),
            (0.05, 0.09),
            (0.044, 0.092),
            (0.032, 0.0955),
            (0.017, 0.0978),
            (0, 0.0985),
        ],
        clay,
        96,
    )
    tor('盖口包金', (x, y, z + 0.087), 0.0503, 0.00086, bronze)
    cyl('盖纽座', (x, y, z + 0.0995), 0.009, 0.006, bronze, 0.00135)
    orb('盖纽', (x, y, z + 0.106), (0.013, 0.013, 0.0072), wood)
    into('03 · 壶嘴和绕藤提梁')
    # 沿壶嘴中心线生成逐渐收窄的外壁，再反向生成内壁。
    coords = [
        (-0.056, -0.004, 0.037, 0.021),
        (-0.072, -0.007, 0.041, 0.018),
        (-0.084, -0.012, 0.052, 0.015),
        (-0.093, -0.016, 0.068, 0.0125),
        (-0.101, -0.02, 0.082, 0.0105),
        (-0.109, -0.024, 0.091, 0.0098),
        (-0.114, -0.026, 0.096, 0.0109),
    ]
    centers = [Vector((x + i, y + j, z + k)) for i, j, k, _ in coords]

    def spout():
        verts = []
        faces = []
        segs = 48
        axes = []
        for j in range(len(centers)):
            tangent = (centers[min(len(centers) - 1, j + 1)] - centers[max(0, j - 1)]).normalized()
            u = tangent.cross(Vector((0, 1, 0))).normalized()
            v = tangent.cross(u).normalized()
            axes.append((u, v))
        for j in [*range(len(centers)), *reversed(range(len(centers)))]:
            rad = coords[j][3] - (0.002 if len(verts) >= segs * len(centers) else 0)
            u, v = axes[j]
            for k in range(segs):
                a = 2 * pi * k / segs
                verts.append(tuple(centers[j] + rad * (u * cos(a) + v * sin(a))))
        for j in range(2 * len(centers) - 1):
            for k in range(segs):
                r = j * segs + k
                t = j * segs + (k + 1) % segs
                faces.append((r, t, t + segs, r + segs))
        me = bpy.data.meshes.new('壶嘴分段截面')
        me.from_pydata(verts, [], faces)
        me.update()
        o = newobj('渐收壶嘴 · 双层管壁', me, collection)
        for mt in [jade, inside, bronze]:
            me.materials.append(mt)
        for face in me.polygons:
            j = face.index // segs
            face.use_smooth = True
            face.material_index = 2 if j == len(centers) - 1 else 1 if j >= len(centers) else 0
        m = o.modifiers.new('曲面细分', 'SUBSURF')
        m.levels = 1
        m.render_levels = 2

    spout()
    for i in [-1, 1]:
        cyl('提梁铰链', (x + i * 0.064, y, z + 0.071), 0.009, 0.018, bronze, 0.0016, 'X')
        cyl('轴销', (x + i * 0.074, y, z + 0.071), 0.0051, 0.006, wood, 0.00085, 'X')
    curve(
        '弧形黄铜提梁',
        [
            (x - 0.071, y, z + 0.071),
            (x - 0.076, y, z + 0.107),
            (x - 0.058, y, z + 0.142),
            (x - 0.03, y, z + 0.157),
            (x, y, z + 0.161),
            (x + 0.03, y, z + 0.157),
            (x + 0.058, y, z + 0.142),
            (x + 0.076, y, z + 0.107),
            (x + 0.071, y, z + 0.071),
        ],
        0.0043,
        bronze,
    )
    curve(
        '提梁握把',
        [
            (x - 0.043, y, z + 0.152),
            (x - 0.02, y, z + 0.1595),
            (x, y, z + 0.1615),
            (x + 0.02, y, z + 0.1595),
            (x + 0.043, y, z + 0.152),
        ],
        0.0072,
        honey,
    )
    for j in range(-10, 11):
        xx = j * 0.00395
        zz = 0.1615 - 0.0096 * (xx / 0.043) ** 2
        o = tor('藤编绕线', (x + xx, y, z + zz), 0.00724, 0.00081, wood, 'X')
        o.rotation_euler.y = pi / 2 + 0.43 * xx / 0.043
    for index, (a, b, r, mat, mt) in enumerate([(0.058, -0.059, 0.038, clay, drink), (0.123, 0.046, 0.039, jade, darktea)], 1):
        into('0' + str(index + 3) + ' · 茶盏与杯托')
        lathe(
            '杯托 · ' + str(index),
            (a, b, 0.0211),
            [
                (0, 0),
                (0.031, 0),
                (0.039, 0.001),
                (0.047, 0.004),
                (0.048, 0.006),
                (0.047, 0.007),
                (0.043, 0.0065),
                (0.034, 0.004),
                (0, 0.004),
            ],
            wood,
            84,
        )
        v = 0.0251
        lathe(
            '茶盏 · ' + str(index),
            (a, b, v),
            [
                (0, 0),
                (0.017, 0),
                (0.019, 0.001),
                (0.019, 0.004),
                (0.024, 0.006),
                (0.03, 0.011),
                (0.034, 0.018),
                (0.036, 0.025),
                (r, 0.039),
                (r - 0.001, 0.041),
                (r - 0.003, 0.041),
                (r - 0.004, 0.039),
                (0.032, 0.026),
                (0.03, 0.02),
                (0.026, 0.014),
                (0.019, 0.009),
                (0, 0.007),
            ],
            mat,
        )
        tor('金边', (a, b, v + 0.0403), r - 0.0019, 0.00096, bronze)
        cyl('茶汤', (a, b, v + 0.0323), 0.03355, 0.0017, mt, 0.0006)
        tor('液面弯月线', (a, b, v + 0.033), 0.0328, 0.00036, mt)
    return (
        (
            '练习一　选择茶盏侧面母线，把杯口向外推 2 毫米并同步调整金边。\n'
            '练习二　壶嘴使用内外两层截面与细分曲面，关闭细分比较。\n'
            '练习三　托盘的竹片可用阵列间距与数量调整。该场景供外观练习，壶嘴没有打通至内腔。'
        ),
        ((0, 0, 0.079), 0.41, 0, (0.55, -1.57, 1.1), 'bfc4b5', 1.255, 0.33),
    )


def radio():
    shell = material('海湾蓝搪瓷', '276966', 0.34, 0.25)
    dark = material('深色橡胶', '172826', 0.05, 0.47)
    saffron = material('蜜蜡金属', 'e2ae68', 0.72, 0.27)
    cream = material('米白树脂', 'f3dfbd', 0.08, 0.29)
    ink = material('显示窗', '0c201f', 0.18, 0.21)
    orange = material('刻度指针', 'fa592c', 0.3, 0.3, 0.24)
    dial = material('微光示数', 'ffdc99', 0.1, 0.34, 0.58)
    brn = material('手柄皮革', '9c512f', 0.02, 0.4)
    steel = material('天线', 'b2bfbb', 0.82, 0.2)
    box('机身 · 17 毫米圆角', (0, 0, 0.091), (0.268, 0.098, 0.164), shell, 0.017, 8)
    box('面板衬边', (0, -0.042, 0.091), (0.257, 0.023, 0.152), saffron, 0.011, 7)
    box('奶油色前面板', (0, -0.045, 0.091), (0.253, 0.021, 0.148), cream, 0.0103, 7)
    for i in [-1, 1]:
        for j in [-1, 1]:
            cyl('防滑支脚', (i * 0.098, j * 0.029, 0.006), 0.013, 0.012, dark, 0.002)
    into('02 · 喇叭和格栅')
    cx, cz = (-0.056, 0.092)
    cyl('扬声器包边', (cx, -0.057, cz), 0.061, 0.0094, shell, 0.002, 'Y')
    cyl('下沉式网面', (cx, -0.062, cz), 0.056, 0.004, ink, 0.001, 'Y')
    tor('亮金内缘', (cx, -0.064, cz), 0.056, 0.0015, saffron, 'Y')
    for i in range(-11, 12):
        zz = 0.00455 * i
        dx = math.sqrt(0.0535 ** 2 - zz ** 2)
        box(
            '横栅 %02d' % (i + 12),
            (cx, -0.0658, cz + zz),
            (2 * dx, 0.0033, 0.00212),
            shell,
            0.001,
            3,
        )
    for i in range(-13, 14):
        dx = 0.0037 * i
        h = math.sqrt(0.053 ** 2 - dx ** 2)
        box('网底织线', (cx + dx, -0.0645, cz), (0.00065, 0.00065, h * 2), dark, 0.0002, 2)
    cyl('音盆标牌', (cx, -0.068, cz), 0.0112, 0.0043, saffron, 0.00095, 'Y')
    cyl('标牌嵌件', (cx, -0.0702, cz), 0.0087, 0.0014, cream, 0.00032, 'Y')
    label('铭牌', 'N', (cx, -0.0711, cz), 0.01, shell)
    into('03 · 调谐与音量')
    box('窗框', (0.063, -0.0565, 0.125), (0.106, 0.008, 0.044), saffron, 0.0038)
    box('背光窗', (0.063, -0.0602, 0.125), (0.101, 0.005, 0.038), ink, 0.00235)
    linear(box('刻度 · 短', (0.019, -0.0632, 0.124), (0.00046, 0.00055, 0.005), dial, 0.00016, 2), 45, (0.002, 0, 0))
    linear(box('刻度 · 长', (0.019, -0.06325, 0.126), (0.00083, 0.00058, 0.009), dial, 0.00015, 2), 12, (0.008, 0, 0))
    for j, s in enumerate(['88', '92', '96', '100', '104', '108']):
        label('调频刻度 ' + s, s, (0.022 + 0.016 * j, -0.0636, 0.135), 0.0055, cream)
    box('调台定位线', (0.071, -0.0638, 0.125), (0.00136, 0.00072, 0.032), orange, 0.00025)
    label('频段标记', 'FM      /      MHz', (0.045, -0.0637, 0.114), 0.0049, dial)
    for x, angle, n in [(0.036, 0.62, '音量'), (0.091, -0.7, '调台')]:
        z = 0.063
        cyl(n + '座', (x, -0.0585, z), 0.021, 0.008, shell, 0.0017, 'Y')
        cyl(n + '黄铜外圈', (x, -0.064, z), 0.017, 0.012, saffron, 0.0016, 'Y')
        cyl(n + '旋钮', (x, -0.071, z), 0.0145, 0.008, cream, 0.0021, 'Y')
        box('定位线', (x + 0.009 * sin(angle), -0.0752, z + 0.009 * cos(angle)), (0.00172, 0.0009, 0.0084), shell, 0.00039).rotation_euler.y = angle
        for j in range(13):
            a = radians(-124 + 248 * j / 12)
            orb(
                '点刻度',
                (x + 0.023 * sin(a), -0.0558, z + 0.023 * cos(a)),
                (0.00083, 0.00055, 0.00083),
                shell,
            )
        label('旋钮下标', 'VOL' if x < 0.05 else 'TUNE', (x, -0.056, 0.034), 0.0069, shell)
    label('箱体代号', 'B A Y     /     8 6', (0.063, -0.0561, 0.0943), 0.0073, shell)
    into('04 · 把手和拉杆天线')
    for i in [-1, 1]:
        box('把手座', (i * 0.084, 0.002, 0.174), (0.024, 0.023, 0.009), saffron, 0.0038)
        box('提柄侧柱', (i * 0.084, 0.002, 0.191), (0.009, 0.014, 0.033), saffron, 0.0038)
    box('提柄顶梁', (0, 0.002, 0.207), (0.177, 0.014, 0.012), saffron, 0.0048)
    box('皮革包覆', (0, 0.002, 0.207), (0.127, 0.02, 0.017), brn, 0.0079, 6)
    for i in [-1, 1]:
        box('金属束圈', (i * 0.06, 0.002, 0.207), (0.004, 0.021, 0.0176), saffron, 0.0017)
    cyl('天线轴套', (-0.11, 0.026, 0.175), 0.006, 0.014, steel, 0.001)

    def linepole(a, b, r, mt):
        a = Vector(a)
        b = Vector(b)
        o = cyl('伸缩杆', (a + b) / 2, r, (b - a).length, mt, 0.00015)
        o.rotation_euler = (b - a).to_track_quat('Z', 'Y').to_euler()

    linepole((-0.11, 0.026, 0.182), (-0.134, 0.027, 0.215), 0.0023, steel)
    linepole((-0.134, 0.027, 0.215), (-0.156, 0.028, 0.245), 0.00135, steel)
    orb('天线端帽', (-0.156, 0.028, 0.245), (0.003, 0.003, 0.003), saffron)
    linear(box('侧散热缝', (0.134, 0.001, 0.054), (0.001, 0.056, 0.0029), dark, 0.00043), 10, (0, 0, 0.0072))
    for i in range(4):
        box(
            '频段切换键',
            (0.033 + 0.011 * i, -0.017, 0.175),
            (0.009, 0.017, 0.0065),
            orange if i == 0 else cream,
            0.002,
        )
    return (
        (
            '练习一　主机身倒角宽度 17 毫米，调整宽度和段数观察高光。\n'
            '练习二　长短刻度、侧面散热缝来自线性阵列。试试间距与重复次数。\n'
            '练习三　调谐与音量、把手和拉杆天线分别收在两个集合里，可单独拆解。'
        ),
        ((-0.01, 0, 0.119), 0.303, 0, (0.84, -1.8, 0.7), 'c5b296', 1.38, 0.34),
    )


def make_vent(gold, offset=0):
    z = offset + 0.0016
    base = cyl('A · 通风板直径 96 毫米', (0, 0, z), 0.048, 0.0032, gold, 0, 'Z', 128)
    into('05 · 通风环孔位与轴心' if offset else '02 · 可调孔位与阵列轴心')
    tools = []
    tools.append(cyl('B · 24 毫米中心孔', (0, 0, z), 0.012, 0.011, None, 0, 'Z', 64))
    tools.append(around(cyl('C · 直径 6.2 的通风孔', (0.034, 0, z), 0.0031, 0.011, None, 0, 'Z', 32), 24, (0, 0, z)))
    tools.append(around(cyl('D · 直径 3.8 的安装孔', (0.021, 0, z), 0.0019, 0.011, None, 0, 'Z', 32), 3, (0, 0, z)))
    for tool in tools:
        tool.display_type = 'WIRE'
        tool.hide_render = True
        tool.hide_set(True)
        mod = base.modifiers.new('差集 · ' + tool.name, 'BOOLEAN')
        mod.operation = 'DIFFERENCE'
        mod.object = tool
        mod.solver = 'EXACT'
    bpy.context.view_layer.update()
    ev = base.evaluated_get(bpy.context.evaluated_depsgraph_get())
    bm = bmesh.new()
    bm.from_mesh(ev.data)
    count = sum(not e.is_manifold for e in bm.edges)
    chi = len(bm.verts) - len(bm.edges) + len(bm.faces)
    volume = abs(bm.calc_volume())
    bm.free()
    # 中心孔、24 个通风孔和 3 个安装孔，欧拉示性数应为 2 - 2 × 28。
    if count != 0 or chi != -54 or volume <= 1.8e-05:
        raise RuntimeError('通风环几何校验失败，请检查布尔差集与孔位。')
    soften(base, 0.00024, 3)


def vent():
    gold = material('哑光黄铜', 'be8e4e', 0.72, 0.24)
    make_vent(gold)
    return (
        (
            '中心孔 24 毫米。24 个直径 6.2 毫米的散热孔在半径 34 毫米处。3 个安装孔直径 3.8 毫米。\n'
            '练习时在大纲中显示 C，调整阵列数量与轴心角，更新后再隐藏。GLB 只含已应用修改器的通风环。'
        ),
        ((0, 0, 0.0016), 0.096, 0, (0.42, -1.3, 1.78), '5f716f', 1.29, 0.3),
    )


def lamp():
    teal = material('深松绿烤漆', '185552', 0.48, 0.255)
    brass = material('黄铜', 'd8aa65', 0.78, 0.25)
    black = material('深色橡胶', '172421', 0.11, 0.42)
    clay = material('手柄 · 焦糖皮革', 'a0522c', 0.04, 0.5)
    milk = material('磨砂发光管', 'ffcb7c', 0.05, 0.3, 2.8)
    ivory = material('琥珀竖纹', 'ffd88f', 0.18, 0.33, 0.82)
    berry = material('朱红指示点', 'e9663b', 0.12, 0.28)
    cyl('01 · 防滑脚垫', (0, 0, 0.0035), 0.064, 0.007, black, 0.0015)
    lathe(
        '02 · 底座剖面',
        (0, 0, 0),
        [
            (0, 0.006),
            (0.062, 0.006),
            (0.067, 0.007),
            (0.07, 0.01),
            (0.071, 0.014),
            (0.071, 0.033),
            (0.07, 0.036),
            (0.064, 0.041),
            (0.056, 0.043),
            (0, 0.043),
        ],
        teal,
    )
    tor('黄铜底边', (0, 0, 0.014), 0.071, 0.00123, brass)
    tor('上止口', (0, 0, 0.04), 0.064, 0.00148, brass)
    cyl('底圈', (0, 0, 0.046), 0.059, 0.01, black, 0.0018)
    cyl('集光片', (0, 0, 0.051), 0.057, 0.004, brass)
    cyl('功率微调 · 轴套', (0, -0.071, 0.025), 0.013, 0.009, black, 0.001, 'Y')
    cyl('滚花旋钮', (0, -0.077, 0.025), 0.01, 0.01, brass, 0.0012, 'Y')
    box('指针', (0, -0.0822, 0.03), (0.0019, 0.0006, 0.0065), teal, 0.00025)
    orb('指示灯', (0.021, -0.0685, 0.026), (0.0026, 0.0026, 0.0026), berry)
    into('02 · 发光筒与 48 道竖纹')
    lathe(
        '暖色灯胆',
        (0, 0, 0),
        [
            (0, 0.051),
            (0.042, 0.051),
            (0.048, 0.054),
            (0.049, 0.063),
            (0.049, 0.164),
            (0.047, 0.169),
            (0.041, 0.172),
            (0, 0.172),
        ],
        milk,
        96,
    )
    around(cyl('竖向扩散棱', (0.04865, 0, 0.111), 0.00156, 0.116, ivory, 0.00038, 'Z', 12), 48, (0, 0, 0.111))
    for z in [0.057, 0.166]:
        tor('压圈', (0, 0, z), 0.051, 0.0023, brass)
    for k in range(4):
        a = k * pi / 2 + pi / 4
        x, y = (0.059 * cos(a), 0.059 * sin(a))
        cyl('防护柱 %02d' % k, (x, y, 0.106), 0.00236, 0.134, teal, 0.0005)
        for z in [0.048, 0.167]:
            cyl('端套', (x, y, z), 0.0035, 0.01, brass, 0.00075)
    into('03 · 伞盖与通风环')
    lathe(
        '灯帽 · 旋转母线',
        (0, 0, 0),
        [
            (0, 0.168),
            (0.053, 0.168),
            (0.063, 0.17),
            (0.074, 0.173),
            (0.078, 0.174),
            (0.079, 0.176),
            (0.077, 0.179),
            (0.056, 0.19),
            (0.049, 0.192),
            (0.043, 0.192),
            (0, 0.192),
        ],
        teal,
    )
    tor('灯帽镶边', (0, 0, 0.175), 0.078, 0.0015, brass)
    cyl('孔底阴影', (0, 0, 0.192), 0.047, 0.001, black, 0.00015)
    cyl('顶盖螺母', (0, 0, 0.199), 0.014, 0.012, teal, 0.002)
    tor('螺母金边', (0, 0, 0.203), 0.0127, 0.0009, brass)
    make_vent(brass, 0.1926)
    into('04 · 提梁与轴销')
    for i in [-1, 1]:
        cyl('转轴', (i * 0.077, 0, 0.176), 0.008, 0.016, brass, 0.0012, 'X')
        cyl('铆钉', (i * 0.086, 0, 0.176), 0.005, 0.003, teal, 0.0007, 'X')
    curve(
        '弓形提梁',
        [
            (-0.082, 0, 0.176),
            (-0.083, 0, 0.211),
            (-0.065, 0, 0.252),
            (-0.031, 0, 0.269),
            (0, 0, 0.272),
            (0.031, 0, 0.269),
            (0.065, 0, 0.252),
            (0.083, 0, 0.211),
            (0.082, 0, 0.176),
        ],
        0.003,
        brass,
    )
    curve(
        '弧形握把',
        [
            (-0.037, 0, 0.267),
            (-0.019, 0, 0.271),
            (0, 0, 0.272),
            (0.019, 0, 0.271),
            (0.037, 0, 0.267),
        ],
        0.0065,
        clay,
    )
    for i in [-1, 1]:
        cyl('皮革封边', (i * 0.036, 0, 0.2675), 0.0069, 0.0028, brass, 0.00045, 'X').rotation_euler.y = i * (pi / 2 + 0.26)
    return (
        (
            '练习一　选择灯帽，在编辑模式调整右侧轮廓的两个点。旋转修改器已经闭合一周。\n'
            '练习二　扩散棱使用空物体环形阵列。若改成 36 道，让对应轴心的 Z 角为 10 度。\n'
            '练习三　顶部黄铜件与通风环共用建模步骤，可在集合 05 调整孔位和阵列轴心。'
        ),
        ((0, 0, 0.134), 0.278, 0, (0.63, -1.6, 0.61), '657f7c', 1.37, 0.3),
    )


MODELS = {
    "tea": ("03-青釉茶席", tea),
    "radio": ("02-海湾收音机", radio),
    "lamp": ("01-暮港提灯", lamp),
    "vent": ("04-灯罩通风环", vent),
}


def parse_args():
    parser = argparse.ArgumentParser(
        prog="export.py --", description="在新场景中建模并导出。已有同名文件时停止。"
    )
    parser.add_argument("model", choices=MODELS, help="选择要生成的模型")
    parser.add_argument("--output-dir", required=True, help="输出目录，缺失时自动创建")
    parser.add_argument("--format", choices=["both", "blend", "glb"], default="both",
                        help="默认同时导出 BLEND 和 GLB")
    parser.add_argument("--preview-width", type=int, metavar="像素",
                        help="额外用 CPU 渲染 64 到 1920 像素宽的 PNG，默认关闭")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    if not args.output_dir.strip():
        parser.error("--output-dir 不能为空")
    if args.preview_width is not None and not 64 <= args.preview_width <= 1920:
        parser.error("--preview-width 应在 64 到 1920 之间")
    return args


def export_glb(scene, path):
    # 只导出可见的模型，排除布尔工具、阵列轴心和摄影棚。
    bpy.ops.object.select_all(action="DESELECT")
    parts = [
        ob for ob in scene.objects
        if ob.type in {"MESH", "FONT", "CURVE"} and not ob.hide_render and not ob.hide_get()
    ]
    for ob in parts:
        ob.select_set(True)
        # 先保存可编辑的工程和预览，再为 GLB 应用壶嘴细分。
        # 避免 Blender 4.5.0 Alpha 在导出细分网格时遗留内存块。
        for modifier in list(ob.modifiers):
            if modifier.type == "SUBSURF":
                bpy.context.view_layer.objects.active = ob
                if "FINISHED" not in bpy.ops.object.modifier_apply(modifier=modifier.name):
                    raise RuntimeError(f"无法应用细分修改器 {ob.name}")
    bpy.context.view_layer.objects.active = parts[0]
    status = bpy.ops.export_scene.gltf(
        filepath=str(path), export_format="GLB", use_selection=True, use_active_scene=True,
        export_apply=True, export_animations=False, export_cameras=False, export_lights=False,
        export_yup=True,
    )
    bpy.ops.object.select_all(action="DESELECT")
    if "FINISHED" not in status or not path.is_file() or path.stat().st_size < 1024:
        raise RuntimeError("GLB 导出失败，请确认 Blender 已启用 glTF 2.0 导出器。")


def check_startup():
    flags = sys.argv[:sys.argv.index("--")] if "--" in sys.argv else sys.argv
    if (
        not bpy.app.background or not bpy.app.factory_startup
        or "--factory-startup" not in flags or bpy.data.filepath
    ):
        raise RuntimeError("请在独立的 Blender 后台进程中使用 --factory-startup，勿载入工程。")
    scene = bpy.context.scene
    # 只在独立进程的默认启动模板内工作，不删除数据块或加载其他工程。
    if (
        len(bpy.data.scenes) != 1
        or len(scene.collection.children) != 1
        or len(scene.objects) != 3
        or sorted(ob.type for ob in scene.collection.children[0].objects) != ["CAMERA", "LIGHT", "MESH"]
    ):
        raise RuntimeError("启动场景与默认模板不符，已停止。请使用 Blender 的常规模板。")


def build(name, model, files, width):
    global collection
    scene = bpy.context.scene
    print("在后台出厂场景中移出默认立方体、灯和相机，开始建模。", flush=True)
    collection = scene.collection.children[0]
    scene.camera = None
    for ob in list(collection.objects):
        collection.objects.unlink(ob)
    scene.name = name
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.length_unit = "MILLIMETERS"
    collection.name = "01 · 主结构"
    tips, view = model()
    bpy.ops.object.select_all(action="DESELECT")
    if "blend" in files or width:
        setup(group("90 · 工作室灯光与相机"), *view)
    if "blend" in files:
        info = bpy.data.texts.new("读我 · 如何练习.txt")
        info.write(tips)
        scene["练习"] = tips
        scene.render.filepath = "//效果图/"
        status = bpy.ops.wm.save_as_mainfile(
            filepath=str(files["blend"]), copy=True, relative_remap=False, compress=True
        )
        if "FINISHED" not in status:
            raise RuntimeError("BLEND 工程保存失败。")
    if width:
        scene.render.resolution_x = width
        scene.render.resolution_y = round(width * 0.8)
        scene.cycles.samples = 18
        scene.render.filepath = str(files["png"])
        if "FINISHED" not in bpy.ops.render.render(write_still=True):
            raise RuntimeError("PNG 渲染失败。")
    if "glb" in files:
        export_glb(scene, files["glb"])


def main():
    check_startup()
    args = parse_args()
    name, model = MODELS[args.model]
    root = Path(args.output_dir).expanduser().resolve()
    formats = ["blend", "glb"] if args.format == "both" else [args.format]
    if args.preview_width:
        formats.append("png")
    targets = {ext: root / f"{name}.{ext}" for ext in formats}
    for target in targets.values():
        if os.path.lexists(target):
            raise FileExistsError(f"已有同名文件，请换一个输出目录。{target}")
    root.mkdir(parents=True, exist_ok=True)

    # 先在独立临时目录中完成所有导出，最终写入时再次以独占模式检查重名。
    with tempfile.TemporaryDirectory(dir=root, prefix=".model-") as stage:
        files = {ext: Path(stage) / target.name for ext, target in targets.items()}
        build(name, model, files, args.preview_width)
        for ext, target in targets.items():
            with files[ext].open("rb") as source, target.open("xb") as output:
                shutil.copyfileobj(source, output)
            print(f"已导出 {target}", flush=True)


if __name__ == "__main__":
    main()
