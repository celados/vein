// Port of ThreeRT webgpu/sample/demos/{circuit,kit}.ts without three.js. The scene graph, matrix math and
// animation follow three.js semantics. The same file compiles with vein and tsn, and runs in JavaScriptCore
// after type stripping.
// The original is Copyright (c) 2026 Meshy LLC, MIT. See LICENSE-threert.
type TsnHandle = number;

/** `vertices` interleaves position and normal. `draws` holds [firstVertex, vertexCount, firstInstance, instanceCount]. */
declare function defineCircuit(vertices: Float32Array, draws: Uint32Array): void;
declare function uploadCircuit(uniforms: Float32Array, instances: Float32Array): void;

type Triple = [number, number, number];
type Section = [z: number, y: number, w: number, h: number, x?: number];

const ASPECT = 1920 / 1080;
const INSTANCE_FLOATS = 18;
const UNIFORM_FLOATS = 56;

class Vec3 {
    x: number;
    y: number;
    z: number;

    constructor(x: number, y: number, z: number) {
        this.x = x;
        this.y = y;
        this.z = z;
    }

    set(x: number, y: number, z: number): void {
        this.x = x;
        this.y = y;
        this.z = z;
    }

    length(): number {
        return Math.sqrt(this.x * this.x + this.y * this.y + this.z * this.z);
    }

    normalize(): void {
        const s = 1 / (this.length() || 1);
        this.x *= s;
        this.y *= s;
        this.z *= s;
    }

    subVectors(a: Vec3, b: Vec3): void {
        this.x = a.x - b.x;
        this.y = a.y - b.y;
        this.z = a.z - b.z;
    }

    crossVectors(a: Vec3, b: Vec3): void {
        const ax = a.x, ay = a.y, az = a.z;
        const bx = b.x, by = b.y, bz = b.z;
        this.x = ay * bz - az * by;
        this.y = az * bx - ax * bz;
        this.z = ax * by - ay * bx;
    }
}

class Quat {
    x = 0;
    y = 0;
    z = 0;
    w = 1;

    /** Intrinsic XYZ order, matching the THREE.Euler default. */
    setFromEuler(ex: number, ey: number, ez: number): void {
        const c1 = Math.cos(ex / 2), c2 = Math.cos(ey / 2), c3 = Math.cos(ez / 2);
        const s1 = Math.sin(ex / 2), s2 = Math.sin(ey / 2), s3 = Math.sin(ez / 2);
        this.x = s1 * c2 * c3 + c1 * s2 * s3;
        this.y = c1 * s2 * c3 - s1 * c2 * s3;
        this.z = c1 * c2 * s3 + s1 * s2 * c3;
        this.w = c1 * c2 * c3 - s1 * s2 * s3;
    }

    setFromRotationMatrix(m: Mat4): void {
        const te = m.elements;
        const m11 = te[0], m12 = te[4], m13 = te[8];
        const m21 = te[1], m22 = te[5], m23 = te[9];
        const m31 = te[2], m32 = te[6], m33 = te[10];
        const trace = m11 + m22 + m33;
        if (trace > 0) {
            const s = 0.5 / Math.sqrt(trace + 1);
            this.w = 0.25 / s;
            this.x = (m32 - m23) * s;
            this.y = (m13 - m31) * s;
            this.z = (m21 - m12) * s;
        } else if (m11 > m22 && m11 > m33) {
            const s = 2 * Math.sqrt(1 + m11 - m22 - m33);
            this.w = (m32 - m23) / s;
            this.x = 0.25 * s;
            this.y = (m12 + m21) / s;
            this.z = (m13 + m31) / s;
        } else if (m22 > m33) {
            const s = 2 * Math.sqrt(1 + m22 - m11 - m33);
            this.w = (m13 - m31) / s;
            this.x = (m12 + m21) / s;
            this.y = 0.25 * s;
            this.z = (m23 + m32) / s;
        } else {
            const s = 2 * Math.sqrt(1 + m33 - m11 - m22);
            this.w = (m21 - m12) / s;
            this.x = (m13 + m31) / s;
            this.y = (m23 + m32) / s;
            this.z = 0.25 * s;
        }
    }

    /** this = this * (rotation of `angle` about local Z). */
    rotateZ(angle: number): void {
        const bz = Math.sin(angle / 2), bw = Math.cos(angle / 2);
        const ax = this.x, ay = this.y, az = this.z, aw = this.w;
        this.x = ax * bw + ay * bz;
        this.y = ay * bw - ax * bz;
        this.z = az * bw + aw * bz;
        this.w = aw * bw - az * bz;
    }
}

const axisX = new Vec3(0, 0, 0);
const axisY = new Vec3(0, 0, 0);
const axisZ = new Vec3(0, 0, 0);

/** Column-major 4x4 matrix. */
class Mat4 {
    elements: number[] = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

    copy(m: Mat4): void {
        const te = this.elements;
        const me = m.elements;
        for (let i = 0; i < 16; i++) te[i] = me[i];
    }

    compose(position: Vec3, q: Quat, scale: Vec3): void {
        const te = this.elements;
        const x = q.x, y = q.y, z = q.z, w = q.w;
        const x2 = x + x, y2 = y + y, z2 = z + z;
        const xx = x * x2, xy = x * y2, xz = x * z2;
        const yy = y * y2, yz = y * z2, zz = z * z2;
        const wx = w * x2, wy = w * y2, wz = w * z2;
        const sx = scale.x, sy = scale.y, sz = scale.z;
        te[0] = (1 - (yy + zz)) * sx;
        te[1] = (xy + wz) * sx;
        te[2] = (xz - wy) * sx;
        te[3] = 0;
        te[4] = (xy - wz) * sy;
        te[5] = (1 - (xx + zz)) * sy;
        te[6] = (yz + wx) * sy;
        te[7] = 0;
        te[8] = (xz + wy) * sz;
        te[9] = (yz - wx) * sz;
        te[10] = (1 - (xx + yy)) * sz;
        te[11] = 0;
        te[12] = position.x;
        te[13] = position.y;
        te[14] = position.z;
        te[15] = 1;
    }

    multiplyMatrices(a: Mat4, b: Mat4): void {
        const ae = a.elements;
        const be = b.elements;
        const te = this.elements;
        const a11 = ae[0], a12 = ae[4], a13 = ae[8], a14 = ae[12];
        const a21 = ae[1], a22 = ae[5], a23 = ae[9], a24 = ae[13];
        const a31 = ae[2], a32 = ae[6], a33 = ae[10], a34 = ae[14];
        const a41 = ae[3], a42 = ae[7], a43 = ae[11], a44 = ae[15];
        const b11 = be[0], b12 = be[4], b13 = be[8], b14 = be[12];
        const b21 = be[1], b22 = be[5], b23 = be[9], b24 = be[13];
        const b31 = be[2], b32 = be[6], b33 = be[10], b34 = be[14];
        const b41 = be[3], b42 = be[7], b43 = be[11], b44 = be[15];
        te[0] = a11 * b11 + a12 * b21 + a13 * b31 + a14 * b41;
        te[4] = a11 * b12 + a12 * b22 + a13 * b32 + a14 * b42;
        te[8] = a11 * b13 + a12 * b23 + a13 * b33 + a14 * b43;
        te[12] = a11 * b14 + a12 * b24 + a13 * b34 + a14 * b44;
        te[1] = a21 * b11 + a22 * b21 + a23 * b31 + a24 * b41;
        te[5] = a21 * b12 + a22 * b22 + a23 * b32 + a24 * b42;
        te[9] = a21 * b13 + a22 * b23 + a23 * b33 + a24 * b43;
        te[13] = a21 * b14 + a22 * b24 + a23 * b34 + a24 * b44;
        te[2] = a31 * b11 + a32 * b21 + a33 * b31 + a34 * b41;
        te[6] = a31 * b12 + a32 * b22 + a33 * b32 + a34 * b42;
        te[10] = a31 * b13 + a32 * b23 + a33 * b33 + a34 * b43;
        te[14] = a31 * b14 + a32 * b24 + a33 * b34 + a34 * b44;
        te[3] = a41 * b11 + a42 * b21 + a43 * b31 + a44 * b41;
        te[7] = a41 * b12 + a42 * b22 + a43 * b32 + a44 * b42;
        te[11] = a41 * b13 + a42 * b23 + a43 * b33 + a44 * b43;
        te[15] = a41 * b14 + a42 * b24 + a43 * b34 + a44 * b44;
    }

    /** General inverse by cofactors, as THREE.Matrix4.invert. */
    invert(): void {
        const te = this.elements;
        const n11 = te[0], n21 = te[1], n31 = te[2], n41 = te[3];
        const n12 = te[4], n22 = te[5], n32 = te[6], n42 = te[7];
        const n13 = te[8], n23 = te[9], n33 = te[10], n43 = te[11];
        const n14 = te[12], n24 = te[13], n34 = te[14], n44 = te[15];
        const t1 = n11 * n22 - n21 * n12, t2 = n11 * n32 - n31 * n12, t3 = n11 * n42 - n41 * n12;
        const t4 = n21 * n32 - n31 * n22, t5 = n21 * n42 - n41 * n22, t6 = n31 * n42 - n41 * n32;
        const t7 = n13 * n24 - n23 * n14, t8 = n13 * n34 - n33 * n14, t9 = n13 * n44 - n43 * n14;
        const t10 = n23 * n34 - n33 * n24, t11 = n23 * n44 - n43 * n24, t12 = n33 * n44 - n43 * n34;
        const det = t1 * t12 - t2 * t11 + t3 * t10 + t4 * t9 - t5 * t8 + t6 * t7;
        const s = det === 0 ? 0 : 1 / det;
        te[0] = (n22 * t12 - n32 * t11 + n42 * t10) * s;
        te[1] = (n31 * t11 - n21 * t12 - n41 * t10) * s;
        te[2] = (n24 * t6 - n34 * t5 + n44 * t4) * s;
        te[3] = (n33 * t5 - n23 * t6 - n43 * t4) * s;
        te[4] = (n32 * t9 - n12 * t12 - n42 * t8) * s;
        te[5] = (n11 * t12 - n31 * t9 + n41 * t8) * s;
        te[6] = (n34 * t3 - n14 * t6 - n44 * t2) * s;
        te[7] = (n13 * t6 - n33 * t3 + n43 * t2) * s;
        te[8] = (n12 * t11 - n22 * t9 + n42 * t7) * s;
        te[9] = (n21 * t9 - n11 * t11 - n41 * t7) * s;
        te[10] = (n14 * t5 - n24 * t3 + n44 * t1) * s;
        te[11] = (n23 * t3 - n13 * t5 - n43 * t1) * s;
        te[12] = (n22 * t8 - n12 * t10 - n32 * t7) * s;
        te[13] = (n11 * t10 - n21 * t8 + n31 * t7) * s;
        te[14] = (n24 * t2 - n14 * t4 - n34 * t1) * s;
        te[15] = (n13 * t4 - n23 * t2 + n33 * t1) * s;
    }

    /** Rotation looking from `eye` toward `target` down -Z. */
    lookAt(eye: Vec3, target: Vec3, up: Vec3): void {
        const te = this.elements;
        axisZ.subVectors(eye, target);
        if (axisZ.length() === 0) axisZ.z = 1;
        axisZ.normalize();
        axisX.crossVectors(up, axisZ);
        if (axisX.length() === 0) {
            axisZ.z += 0.0001;
            axisZ.normalize();
            axisX.crossVectors(up, axisZ);
        }
        axisX.normalize();
        axisY.crossVectors(axisZ, axisX);
        te[0] = axisX.x;
        te[4] = axisY.x;
        te[8] = axisZ.x;
        te[1] = axisX.y;
        te[5] = axisY.y;
        te[9] = axisZ.y;
        te[2] = axisX.z;
        te[6] = axisY.z;
        te[10] = axisZ.z;
    }

    makePerspective(left: number, right: number, top: number, bottom: number, near: number, far: number): void {
        const te = this.elements;
        te[0] = 2 * near / (right - left);
        te[4] = 0;
        te[8] = (right + left) / (right - left);
        te[12] = 0;
        te[1] = 0;
        te[5] = 2 * near / (top - bottom);
        te[9] = (top + bottom) / (top - bottom);
        te[13] = 0;
        te[2] = 0;
        te[6] = 0;
        te[10] = -far / (far - near);
        te[14] = -far * near / (far - near);
        te[3] = 0;
        te[7] = 0;
        te[11] = -1;
        te[15] = 0;
    }
}

class Node3D {
    parent: Node3D | null = null;
    children: Node3D[] = [];
    position = new Vec3(0, 0, 0);
    scale = new Vec3(1, 1, 1);
    quaternion = new Quat();
    matrix = new Mat4();
    matrixWorld = new Mat4();
    matrixAutoUpdate = true;
    matrixWorldNeedsUpdate = true;

    add(child: Node3D): void {
        child.parent = this;
        this.children.push(child);
    }

    setRotation(x: number, y: number, z: number): void {
        this.quaternion.setFromEuler(x, y, z);
    }

    updateMatrix(): void {
        this.matrix.compose(this.position, this.quaternion, this.scale);
        this.matrixWorldNeedsUpdate = true;
    }

    /** Bakes the local transform. The world transform still follows the parent. */
    freeze(): void {
        this.updateMatrix();
        this.matrixAutoUpdate = false;
    }

    updateMatrixWorld(force: boolean): void {
        if (this.matrixAutoUpdate) this.updateMatrix();
        let moved = force;
        if (this.matrixWorldNeedsUpdate || force) {
            const parent = this.parent;
            if (parent === null) this.matrixWorld.copy(this.matrix);
            else this.matrixWorld.multiplyMatrices(parent.matrixWorld, this.matrix);
            this.matrixWorldNeedsUpdate = false;
            moved = true;
        }
        const children = this.children;
        for (let i = 0; i < children.length; i++) children[i].updateMatrixWorld(moved);
    }
}

const worldUp = new Vec3(0, 1, 0);
const lookTarget = new Vec3(0, 0, 0);
const lookMatrix = new Mat4();

class PerspectiveCamera extends Node3D {
    fov: number;
    aspect: number;
    near: number;
    far: number;
    projectionMatrix = new Mat4();
    matrixWorldInverse = new Mat4();

    constructor(fov: number, aspect: number, near: number, far: number) {
        super();
        this.fov = fov;
        this.aspect = aspect;
        this.near = near;
        this.far = far;
        this.updateProjectionMatrix();
    }

    updateProjectionMatrix(): void {
        const top = this.near * Math.tan(Math.PI / 180 * 0.5 * this.fov);
        const height = 2 * top;
        const width = this.aspect * height;
        const left = -0.5 * width;
        this.projectionMatrix.makePerspective(left, left + width, top, top - height, this.near, this.far);
    }

    lookAt(x: number, y: number, z: number): void {
        lookTarget.set(x, y, z);
        lookMatrix.lookAt(this.position, lookTarget, worldUp);
        this.quaternion.setFromRotationMatrix(lookMatrix);
    }

    rotateZ(angle: number): void {
        this.quaternion.rotateZ(angle);
    }

    updateViewMatrix(): void {
        this.matrixWorldInverse.copy(this.matrixWorld);
        this.matrixWorldInverse.invert();
    }
}

function srgbToLinear(c: number): number {
    return c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4);
}

class Color {
    r = 0;
    g = 0;
    b = 0;

    constructor(hex: number) {
        this.setHex(hex);
    }

    setHex(hex: number): void {
        this.r = srgbToLinear(((hex >> 16) & 255) / 255);
        this.g = srgbToLinear(((hex >> 8) & 255) / 255);
        this.b = srgbToLinear((hex & 255) / 255);
    }

    multiplyScalar(s: number): void {
        this.r *= s;
        this.g *= s;
        this.b *= s;
    }
}

class Material {
    color: Color;
    roughness: number;
    metalness: number;
    /** 1 for unlit neon, 0 for shaded surfaces. */
    emissive: number;

    constructor(color: Color, roughness: number, metalness: number, emissive: number) {
        this.color = color;
        this.roughness = roughness;
        this.metalness = metalness;
        this.emissive = emissive;
    }
}

function metal(hex: number, roughness: number, metalness: number): Material {
    return new Material(new Color(hex), roughness, metalness, 0);
}

function lit(hex: number, power: number): Material {
    const color = new Color(hex);
    color.multiplyScalar(power);
    return new Material(color, 1, 0, 1);
}

const vertices: number[] = [];

class Geometry {
    first: number;
    count: number;

    constructor(first: number, count: number) {
        this.first = first;
        this.count = count;
    }
}

function pushVertex(p: Vec3, n: Vec3): void {
    vertices.push(p.x, p.y, p.z, n.x, n.y, n.z);
}

const edgeA = new Vec3(0, 0, 0);
const edgeB = new Vec3(0, 0, 0);
const faceNormal = new Vec3(0, 0, 0);

function pushFlatTriangle(a: Vec3, b: Vec3, c: Vec3): void {
    edgeA.subVectors(c, b);
    edgeB.subVectors(a, b);
    faceNormal.crossVectors(edgeA, edgeB);
    faceNormal.normalize();
    pushVertex(a, faceNormal);
    pushVertex(b, faceNormal);
    pushVertex(c, faceNormal);
}

function boxGeometry(): Geometry {
    const first = vertices.length / 6;
    for (let axis = 0; axis < 3; axis++) {
        for (let side = -1; side <= 1; side += 2) {
            const corner = (u: number, v: number): Vec3 => {
                const h = 0.5 * side;
                if (axis === 0) return new Vec3(h, u, v * side);
                if (axis === 1) return new Vec3(v * side, h, u);
                return new Vec3(u, v * side, h);
            };
            const a = corner(-0.5, -0.5), b = corner(0.5, -0.5), c = corner(0.5, 0.5), d = corner(-0.5, 0.5);
            pushFlatTriangle(a, b, c);
            pushFlatTriangle(a, c, d);
        }
    }
    return new Geometry(first, vertices.length / 6 - first);
}

function cylinderGeometry(segments: number): Geometry {
    const first = vertices.length / 6;
    const up = new Vec3(0, 1, 0);
    const down = new Vec3(0, -1, 0);
    const top = new Vec3(0, 0.5, 0);
    const bottom = new Vec3(0, -0.5, 0);
    for (let i = 0; i < segments; i++) {
        const t0 = i / segments * Math.PI * 2, t1 = (i + 1) / segments * Math.PI * 2;
        const n0 = new Vec3(Math.sin(t0), 0, Math.cos(t0));
        const n1 = new Vec3(Math.sin(t1), 0, Math.cos(t1));
        const a = new Vec3(n0.x, 0.5, n0.z), b = new Vec3(n0.x, -0.5, n0.z);
        const c = new Vec3(n1.x, -0.5, n1.z), d = new Vec3(n1.x, 0.5, n1.z);
        pushVertex(a, n0);
        pushVertex(b, n0);
        pushVertex(d, n1);
        pushVertex(b, n0);
        pushVertex(c, n1);
        pushVertex(d, n1);
        pushVertex(top, up);
        pushVertex(a, up);
        pushVertex(d, up);
        pushVertex(bottom, down);
        pushVertex(c, down);
        pushVertex(b, down);
    }
    return new Geometry(first, vertices.length / 6 - first);
}

const PROFILE: [number, number][] = [
    [0.65, 1], [-0.65, 1], [-1, 0.15], [-0.82, -0.65], [-0.48, -1], [0.48, -1], [0.82, -0.65], [1, 0.15],
];

// Cross sections along the longitudinal axis. Preserve the hard edges between the panels and bevels.
function hull(...sections: Section[]): Geometry {
    const first = vertices.length / 6;
    const points: Vec3[] = [];
    for (const [z, y, w, h, x = 0] of sections) {
        const i = points.length;
        for (const [dx, dy] of PROFILE) points.push(new Vec3(x + dx * w, y + dy * h, z));
        if (i > 0) {
            for (let j = 0; j < 8; j++) {
                const a = i + j, b = i + (j + 1) % 8;
                pushFlatTriangle(points[a - 8], points[b - 8], points[a]);
                pushFlatTriangle(points[a], points[b - 8], points[b]);
            }
        }
    }
    const end = points.length - 8;
    for (let j = 1; j < 7; j++) {
        pushFlatTriangle(points[0], points[j + 1], points[j]);
        pushFlatTriangle(points[end], points[end + j], points[end + j + 1]);
    }
    return new Geometry(first, vertices.length / 6 - first);
}

const box = boxGeometry();
const cylinder = cylinderGeometry(96);

/** Copies of one geometry and material. Each instance is a frozen child node. */
class InstancedMesh extends Node3D {
    geometry: Geometry;
    material: Material;
    firstInstance = 0;

    constructor(geometry: Geometry, material: Material) {
        super();
        this.geometry = geometry;
        this.material = material;
    }

    pack(out: Float32Array): void {
        const { color, roughness, metalness, emissive } = this.material;
        const { r, g, b } = color;
        const children = this.children;
        let o = this.firstInstance * INSTANCE_FLOATS;
        for (let i = 0; i < children.length; i++) {
            const m = children[i].matrixWorld.elements;
            out[o] = m[0];
            out[o + 1] = m[4];
            out[o + 2] = m[8];
            out[o + 3] = m[12];
            out[o + 4] = m[1];
            out[o + 5] = m[5];
            out[o + 6] = m[9];
            out[o + 7] = m[13];
            out[o + 8] = m[2];
            out[o + 9] = m[6];
            out[o + 10] = m[10];
            out[o + 11] = m[14];
            out[o + 12] = r;
            out[o + 13] = g;
            out[o + 14] = b;
            out[o + 15] = emissive;
            out[o + 16] = roughness;
            out[o + 17] = metalness;
            o += INSTANCE_FLOATS;
        }
    }
}

const meshes: InstancedMesh[] = [];

/** Batches static pieces by geometry and material. Animate their parent. */
class Batch {
    private group = new Node3D();
    private parts: InstancedMesh[] = [];

    add(geometry: Geometry, material: Material, pos: Triple, size: Triple, rotation: Triple = [0, 0, 0]): void {
        const piece = new Node3D();
        piece.position.set(pos[0], pos[1], pos[2]);
        piece.scale.set(size[0], size[1], size[2]);
        piece.setRotation(rotation[0], rotation[1], rotation[2]);
        piece.freeze();
        let target: InstancedMesh | null = null;
        for (const mesh of this.parts) {
            if (mesh.geometry === geometry && mesh.material === material) target = mesh;
        }
        if (target === null) {
            target = new InstancedMesh(geometry, material);
            this.parts.push(target);
        }
        target.add(piece);
    }

    box(material: Material, pos: Triple, size: Triple, rotation: Triple = [0, 0, 0]): void {
        this.add(box, material, pos, size, rotation);
    }

    build(parent: Node3D): Node3D {
        for (const mesh of this.parts) {
            this.group.add(mesh);
            meshes.push(mesh);
        }
        parent.add(this.group);
        return this.group;
    }
}

class DirectionalLight extends Node3D {
    color: Color;

    constructor(hex: number, strength: number, at: Triple) {
        super();
        this.color = new Color(hex);
        this.color.multiplyScalar(strength);
        this.position.set(at[0], at[1], at[2]);
    }
}

const exhaust = lit(0x28cfff, 9);

function racer(scene: Node3D): Node3D {
    const b = new Batch();
    const ivory = metal(0xe2e6eb, 0.22, 0.43);
    const orange = metal(0xff5216, 0.24, 0.32);
    const black = metal(0x181929, 0.23, 0.65);
    const silver = metal(0x95afc1, 0.18, 0.78);
    const canopy = metal(0x263653, 0.055, 0.89);
    const core = lit(0xe5fbff, 5);
    const stop = lit(0xff2707, 8);
    const unit: Triple = [1, 1, 1];
    const zero: Triple = [0, 0, 0];
    b.add(hull([-2.35, -0.02, 0.08, 0.04], [-1.25, 0.02, 0.33, 0.12], [0.44, 0.07, 0.56, 0.26], [1.28, 0.05, 0.34, 0.18]), ivory, zero, unit);
    b.add(hull([-2.2, -0.1, 0.09, 0.03], [-0.6, -0.1, 0.4, 0.13], [0.6, -0.05, 0.59, 0.25], [1.41, 0, 0.45, 0.19]), black, zero, unit);
    b.add(hull([-1.4, 0.11, 0.1, 0.03], [-0.55, 0.24, 0.28, 0.18], [0.12, 0.28, 0.31, 0.21], [0.6, 0.26, 0.22, 0.07]), canopy, zero, unit);
    b.add(hull([0.13, 0.37, 0.20, 0.06], [0.45, 0.31, 0.33, 0.14], [1.37, 0.15, 0.245, 0.08]), orange, zero, unit);
    for (let i = 0; i < 6; i++) {
        b.box(black, [0, 0.422 - i * 0.031, 0.565 + i * 0.13], [0.37 - i * 0.023, 0.03, 0.064], [0.215, 0, 0]);
    }
    b.box(stop, [0, 0.08, 1.419], [0.61, 0.04, 0.02]);
    for (const s of [-1, 1]) {
        // Lateral nacelle, swept foil and rudder.
        b.add(hull([-1.56, 0.02, 0.09, 0.045, 0.67 * s], [-0.45, 0.08, 0.23, 0.14, 0.85 * s], [0.82, 0.03, 0.36, 0.29, 1.04 * s], [1.34, 0.05, 0.32, 0.26, 1.07 * s]), ivory, zero, unit);
        b.add(hull([-1.6, 0.045, 0.075, 0.035, 0.68 * s], [-0.7, 0.12, 0.11, 0.095, 0.8 * s], [0.58, 0.22, 0.13, 0.095, 1.02 * s], [1.26, 0.215, 0.07, 0.12, 1.07 * s]), orange, zero, unit);
        b.add(hull([-1.1, -0.04, 0.08, 0.04, 0.32 * s], [0.22, 0, 0.52, 0.12, 0.71 * s], [1.21, 0.11, 0.62, 0.08, 1.05 * s], [1.55, 0.18, 0.05, 0.04, 1.76 * s]), black, zero, unit);
        b.add(hull([-0.31, 0.05, 0.04, 0.02, 1.05 * s], [0.95, 0.21, 0.07, 0.17, 1.45 * s], [1.62, 0.35, 0.035, 0.29, 1.68 * s]), orange, zero, unit);
        b.box(stop, [1.68 * s, 0.34, 1.628], [0.035, 0.46, 0.012]);
        b.box(core, [1.39 * s, 0.225, 0.75], [0.03, 0.045, 1.27], [-0.14, 0.305 * s, 0]);
        b.box(black, [0.57 * s, 0.02, 0.72], [0.14, 0.17, 1.2]);
        b.box(stop, [0.57 * s, 0.05, 1.33], [0.14, 0.06, 0.02]);
        const ring = (m: Material, z: number, r: number, depth: number): void =>
            b.add(cylinder, m, [1.065 * s, 0.032, z], [r, depth, r], [Math.PI / 2, 0, 0]);
        ring(black, 1.36, 0.287, 0.22);
        ring(silver, 1.47, 0.261, 0.12);
        ring(exhaust, 1.515, 0.224, 0.09);
        ring(black, 1.55, 0.17, 0.062);
        ring(core, 1.588, 0.118, 0.024);
        ring(exhaust, 1.608, 0.076, 0.03);
        for (let i = 0; i < 9; i++) {
            const a = i * Math.PI * 2 / 9;
            b.box(silver, [1.065 * s + Math.sin(a) * 0.195, 0.032 + Math.cos(a) * 0.195, 1.56], [0.013, 0.07, 0.018], [0, 0, -a]);
        }
        for (let i = 0; i < 3; i++) b.box(black, [1.25 * s, 0.302, 0.81 + i * 0.116], [0.121, 0.028, 0.054], [0, 0, -0.33 * s]);
    }
    return b.build(scene);
}

const STRIDE = 9;
const steel = metal(0x202437, 0.34, 0.43);
const edge = metal(0x636877, 0.28, 0.57);
const dark = metal(0x0f111c, 0.43, 0.15);
const road = metal(0x272941, 0.036, 0.43);
const ice = lit(0x0ddcff, 3.2);
const pink = lit(0xff1958, 4);
const amber = lit(0xff7620, 4.5);
const white = lit(0xc5f4ff, 5.3);

function terrain(scene: Node3D): void {
    const b = new Batch();
    b.box(road, [0, -0.16, -26], [13, 0.32, 86]);
    for (const s of [-1, 1]) {
        b.box(steel, [s * 6.17, 0.58, -26], [0.4, 1.15, 88]);
        b.box(edge, [s * 5.99, 0.54, -26], [0.15, 0.25, 88]);
        b.box(s < 0 ? ice : pink, [s * 5.9, 0.65, -26], [0.05, 0.046, 88]);
        b.box(steel, [s * 5.8, 0.086, -26], [0.3, 0.18, 88]);
        b.box(dark, [s * 3.95, 0, -26], [0.09, 0.009, 88]);
        b.box(edge, [s * 3.85, 0, -26], [0.026, 0.009, 88]);
        b.box(steel, [s * 7.32, 3, -26], [0.36, 8, 88]);
    }
    b.build(scene);
}

function course(scene: Node3D): Node3D {
    const b = new Batch();
    for (let i = -1; i <= 8; i++) {
        const z = -i * STRIDE;
        const alternate = i % 2 === 0;
        const gate = alternate ? ice : pink;
        for (const s of [-1, 1]) {
            const side = s === -1 ? ice : pink;
            b.box(steel, [s * 5.85, 2.17, z], [0.46, 4.86, 0.9], [0, 0, s * 0.21]);
            b.box(steel, [s * 4.32, 5.11, z], [0.58, 3.35, 0.9], [0, 0, s * 0.96]);
            b.box(steel, [s * 1.55, 6.06, z], [3.22, 0.57, 0.9]);
            b.box(gate, [s * 5.59, 2.14, z + 0.44], [0.109, 4.27, 0.094], [0, 0, s * 0.21]);
            b.box(gate, [s * 4.17, 4.86, z + 0.44], [0.11, 3.23, 0.094], [0, 0, s * 0.96]);
            b.box(gate, [s * 1.44, 5.74, z + 0.44], [2.98, 0.107, 0.094]);
            b.box(side, [s * 6.62, 2.1, z - 4.5], [0.06, 0.28, 5.4]);
            b.box(white, [s * 5.58, 1.18, z + 0.5], [0.15, 0.09, 0.17]);
            for (let j = 0; j < 4; j++) {
                b.box(edge, [s * 6.94, 3.38, z - 1.5 - j * 1.7], [0.35, 5.5, 0.3], [0.33, 0, 0]);
                b.box(side, [s * 6.73, 3.7, z - 1.6 - j * 1.7], [0.1, 2.1, 0.078], [0.33, 0, 0]);
                b.box(edge, [s * 4.91, 0.007, z - 1.1 - j * 0.45], [0.68, 0.012, 0.24], [0, s * 0.55, 0]);
            }
            b.box(white, [s * 3.85, 0.009, z - 3.1], [0.07, 0.015, 1.3]);
            b.box(alternate ? amber : side, [s * 5.47, 0.01, z - 4.0], [0.17, 0.016, 6.5]);
            b.box(dark, [s * 2.59, -0.009, z - 2], [5.2, 0.022, 0.031]);
        }
        b.box(steel, [0, 5.74, z + 0.42], [1.09, 0.34, 0.19]);
        for (let j = -1; j <= 1; j++) b.box(white, [j * 0.29, 5.7, z + 0.53], [0.16, 0.072, 0.035]);
    }
    return b.build(scene);
}

const scene = new Node3D();
const camera = new PerspectiveCamera(48, ASPECT, 0.08, 125);
scene.add(camera);
const ship = racer(scene);
terrain(scene);
const tunnel = course(scene);
const key = new DirectionalLight(0xe7eaff, 2.1, [0.3, 18, 4]);
const rim = new DirectionalLight(0xff3971, 2.8, [5, 6, -8]);
const fill = new DirectionalLight(0x18bfff, 18, [0, 2.2, 0.8]);
scene.add(key);
scene.add(rim);
scene.add(fill);

const fog = new Color(0x201835);
const sky = new Color(0xa6beff);
const ground = new Color(0x6543ad);
const viewProjection = new Mat4();
const lightDirection = new Vec3(0, 0, 0);

let instanceCount = 0;
const drawList: number[] = [];
for (const mesh of meshes) {
    mesh.firstInstance = instanceCount;
    drawList.push(mesh.geometry.first, mesh.geometry.count, instanceCount, mesh.children.length);
    instanceCount += mesh.children.length;
}
const instances = new Float32Array(instanceCount * INSTANCE_FLOATS);
const uniforms = new Float32Array(UNIFORM_FLOATS);
defineCircuit(new Float32Array(vertices), new Uint32Array(drawList));

function packColor(at: number, color: Color, w: number): void {
    uniforms[at] = color.r;
    uniforms[at + 1] = color.g;
    uniforms[at + 2] = color.b;
    uniforms[at + 3] = w;
}

function packDirection(at: number, light: DirectionalLight): void {
    const m = light.matrixWorld.elements;
    lightDirection.set(m[12], m[13], m[14]);
    lightDirection.normalize();
    uniforms[at] = lightDirection.x;
    uniforms[at + 1] = lightDirection.y;
    uniforms[at + 2] = lightDirection.z;
}

function packUniforms(): void {
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const vp = viewProjection.elements;
    for (let i = 0; i < 16; i++) uniforms[i] = vp[i];
    const eye = camera.matrixWorld.elements;
    uniforms[16] = eye[12];
    uniforms[17] = eye[13];
    uniforms[18] = eye[14];
    uniforms[19] = 1.03;
    packDirection(20, key);
    packColor(24, key.color, 0);
    packDirection(28, rim);
    packColor(32, rim.color, 0);
    const lamp = fill.matrixWorld.elements;
    uniforms[36] = lamp[12];
    uniforms[37] = lamp[13];
    uniforms[38] = lamp[14];
    uniforms[39] = 6;
    packColor(40, fill.color, 2);
    packColor(44, sky, 0.69);
    packColor(48, ground, 0);
    packColor(52, fog, 0.023);
}

let travelled = 0;
let shift = 0;
let boost = 0;

/** Advances one frame and uploads it. `keys` bits are left, right and boost. Returns the instance count. */
export function advanceCircuit(time: number, dt: number, keys: TsnHandle): number {
    const phase = time * Math.PI / 3;
    const steer = ((keys & 2) !== 0 ? 1 : 0) - ((keys & 1) !== 0 ? 1 : 0);
    const k = 1 - Math.exp(-dt * 5.2);
    shift += (steer * 2.35 - shift) * k;
    boost += (((keys & 4) !== 0 ? 1 : 0) - boost) * k;
    travelled += dt * boost * 17;
    tunnel.position.z = (time * 18 + travelled) % (STRIDE * 2);
    const sway = Math.sin(phase);
    const x = 0.9 * sway + shift;
    ship.position.set(x, 0.69 + 0.045 * Math.sin(phase * 4), 0);
    ship.setRotation(0.024 * Math.cos(phase * 3), -0.087 * Math.cos(phase) - 0.055 * shift, -0.12 * Math.cos(phase) - 0.104 * shift);
    key.position.x = x;
    rim.position.x = 5 + 1.5 * sway;
    fill.position.set(x - 2.35, 2.2, 0.8);
    exhaust.color.setHex(0x28cfff);
    exhaust.color.multiplyScalar(8.5 + boost * 12 + Math.sin(phase * 16));
    camera.fov = 48 + boost * 8;
    camera.updateProjectionMatrix();
    camera.position.set(0.48 * x + 2.71 * Math.cos(phase), 2.14 + 0.72 * Math.sin(phase * 2), 4.96 - 0.33 * Math.cos(phase * 2));
    camera.lookAt(0.78 * x, 0.95, -1.17);
    camera.rotateZ(0.023 * Math.cos(phase) + shift * 0.016);

    scene.updateMatrixWorld(false);
    camera.updateViewMatrix();
    packUniforms();
    for (let i = 0; i < meshes.length; i++) meshes[i].pack(instances);
    uploadCircuit(uniforms, instances);
    return instanceCount;
}
