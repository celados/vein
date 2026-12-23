//! Recorded host-call data: a `[vertex floats, draw words, uniform floats, instance floats]` header, then the arrays.
use crate::engine::Scene;
use std::fs;

pub struct Dump {
    pub vertices: Vec<f32>,
    pub draws: Vec<u32>,
    pub frames: Vec<f32>,
    pub uniform_len: usize,
    pub instance_len: usize,
}

impl Dump {
    pub fn new(scene: &Scene) -> Self {
        Self {
            vertices: scene.vertices.clone(),
            draws: scene.draws.clone(),
            frames: Vec::new(),
            uniform_len: scene.uniforms.len(),
            instance_len: scene.instances.len(),
        }
    }

    pub fn push(&mut self, scene: &Scene) {
        self.frames.extend_from_slice(&scene.uniforms);
        self.frames.extend_from_slice(&scene.instances);
    }

    pub fn write(&self, path: &str) {
        let header = [self.vertices.len(), self.draws.len(), self.uniform_len, self.instance_len].map(|n| n as u32);
        let mut out = bytemuck::cast_slice::<u32, u8>(&header).to_vec();
        out.extend_from_slice(bytemuck::cast_slice(&self.vertices));
        out.extend_from_slice(bytemuck::cast_slice(&self.draws));
        out.extend_from_slice(bytemuck::cast_slice(&self.frames));
        fs::write(path, out).unwrap();
    }

    #[cfg_attr(any(feature = "vein", feature = "tsn", feature = "jsc"), allow(dead_code))]
    pub fn read(path: &str) -> Self {
        let words: Vec<u32> = bytemuck::pod_collect_to_vec(&fs::read(path).unwrap());
        let [vertices, draws, uniform_len, instance_len] = [0, 1, 2, 3].map(|i| words[i] as usize);
        let body = &words[4..];
        Self {
            vertices: bytemuck::cast_slice(&body[..vertices]).to_vec(),
            draws: body[vertices..vertices + draws].to_vec(),
            frames: bytemuck::cast_slice(&body[vertices + draws..]).to_vec(),
            uniform_len,
            instance_len,
        }
    }

    #[cfg_attr(any(feature = "vein", feature = "tsn", feature = "jsc"), allow(dead_code))]
    pub fn frame_count(&self) -> usize {
        self.frames.len() / (self.uniform_len + self.instance_len)
    }

    #[cfg_attr(any(feature = "vein", feature = "tsn", feature = "jsc"), allow(dead_code))]
    pub fn frame(&self, index: usize) -> (&[f32], &[f32]) {
        let size = self.uniform_len + self.instance_len;
        self.frames[index * size..][..size].split_at(self.uniform_len)
    }
}
