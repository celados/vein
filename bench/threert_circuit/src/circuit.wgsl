struct Frame {
    view_projection: mat4x4f,
    eye: vec4f,
    key_direction: vec4f,
    key_color: vec4f,
    rim_direction: vec4f,
    rim_color: vec4f,
    fill_position: vec4f,
    fill_color: vec4f,
    sky: vec4f,
    ground: vec4f,
    fog: vec4f,
}

@group(0) @binding(0) var<uniform> frame: Frame;

struct Varying {
    @builtin(position) clip: vec4f,
    @location(0) world: vec3f,
    @location(1) normal: vec3f,
    @location(2) @interpolate(flat) color: vec4f,
    @location(3) @interpolate(flat) surface: vec2f,
}

@vertex
fn vs(
    @location(0) position: vec3f,
    @location(1) normal: vec3f,
    @location(2) row0: vec4f,
    @location(3) row1: vec4f,
    @location(4) row2: vec4f,
    @location(5) color: vec4f,
    @location(6) surface: vec2f,
) -> Varying {
    let p = vec4f(position, 1);
    let world = vec3f(dot(row0, p), dot(row1, p), dot(row2, p));
    let x = vec3f(row0.x, row1.x, row2.x);
    let y = vec3f(row0.y, row1.y, row2.y);
    let z = vec3f(row0.z, row1.z, row2.z);
    var out: Varying;
    out.clip = frame.view_projection * vec4f(world, 1);
    out.world = world;
    out.normal = cross(y, z) * normal.x + cross(z, x) * normal.y + cross(x, y) * normal.z;
    out.color = color;
    out.surface = surface;
    return out;
}

const PI = 3.14159265;

struct Surface {
    n: vec3f,
    v: vec3f,
    albedo: vec3f,
    f0: vec3f,
    alpha: f32,
}

fn direct(s: Surface, l: vec3f, radiance: vec3f) -> vec3f {
    let h = normalize(l + s.v);
    let nl = saturate(dot(s.n, l));
    let nv = max(dot(s.n, s.v), 1e-3);
    let nh = saturate(dot(s.n, h));
    let a2 = s.alpha * s.alpha;
    let d = nh * nh * (a2 - 1) + 1;
    let visibility = 0.5 / (nl * sqrt(nv * nv * (1 - a2) + a2) + nv * sqrt(nl * nl * (1 - a2) + a2) + 1e-4);
    let fresnel = s.f0 + (1 - s.f0) * pow(1 - saturate(dot(s.v, h)), 5);
    return radiance * nl * (s.albedo / PI + fresnel * (visibility * a2 / (PI * d * d)));
}

fn hemisphere(direction: vec3f) -> vec3f {
    return mix(frame.ground.rgb, frame.sky.rgb, direction.y * 0.5 + 0.5) * frame.sky.w;
}

fn tone(color: vec3f) -> vec3f {
    let x = color * frame.eye.w;
    let mapped = saturate(x * (2.51 * x + 0.03) / (x * (2.43 * x + 0.59) + 0.14));
    return pow(mapped, vec3f(1 / 2.2));
}

@fragment
fn fs(in: Varying) -> @location(0) vec4f {
    let to_eye = frame.eye.xyz - in.world;
    let distance = length(to_eye);
    var rgb = in.color.rgb;
    if in.color.w == 0 {
        let metalness = in.surface.y;
        let roughness = max(in.surface.x, 0.05);
        var s: Surface;
        s.n = normalize(in.normal);
        s.v = to_eye / distance;
        s.albedo = rgb * (1 - metalness);
        s.f0 = mix(vec3f(0.04), rgb, metalness);
        s.alpha = roughness * roughness;

        let to_fill = frame.fill_position.xyz - in.world;
        let d2 = max(dot(to_fill, to_fill), 0.01);
        let window = saturate(1 - pow(d2 / (frame.fill_position.w * frame.fill_position.w), 2));
        rgb = direct(s, frame.key_direction.xyz, frame.key_color.rgb)
            + direct(s, frame.rim_direction.xyz, frame.rim_color.rgb)
            + direct(s, to_fill / sqrt(d2), frame.fill_color.rgb * (window * window / d2))
            + hemisphere(s.n) * s.albedo / PI
            + hemisphere(reflect(-s.v, s.n)) * s.f0 * (1 - 0.7 * roughness);
    }
    let haze = 1 - exp(-pow(frame.fog.w * distance, 2));
    return vec4f(tone(mix(rgb, frame.fog.rgb, haze)), 1);
}
