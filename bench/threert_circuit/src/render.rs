//! Headless 1080p renderer: an offscreen color texture, a depth texture and one buffer readback. No window.
use crate::engine::Scene;
use bytemuck::cast_slice;
use wgpu::*;

pub const WIDTH: u32 = 1920;
pub const HEIGHT: u32 = 1080;
const COLOR: TextureFormat = TextureFormat::Rgba8Unorm;
const DEPTH: TextureFormat = TextureFormat::Depth24Plus;
const VERTEX_BYTES: u64 = 6 * 4;
const INSTANCE_BYTES: u64 = 18 * 4;
const SIZE: Extent3d = Extent3d { width: WIDTH, height: HEIGHT, depth_or_array_layers: 1 };

pub struct Renderer {
    device: Device,
    queue: Queue,
    pipeline: RenderPipeline,
    group: BindGroup,
    uniforms: Buffer,
    vertices: Buffer,
    instances: Buffer,
    draws: Vec<u32>,
    color: Texture,
    color_view: TextureView,
    depth_view: TextureView,
    pub adapter: String,
}

impl Renderer {
    pub fn new(scene: &Scene) -> Self {
        let instance = Instance::new(InstanceDescriptor {
            backends: Backends::METAL,
            ..InstanceDescriptor::new_without_display_handle()
        });
        let adapter = pollster::block_on(instance.request_adapter(&RequestAdapterOptions::default()))
            .expect("no Metal adapter");
        let (device, queue) =
            pollster::block_on(adapter.request_device(&DeviceDescriptor::default())).unwrap();
        let info = adapter.get_info();

        let buffer = |label, size: usize, usage| {
            device.create_buffer(&BufferDescriptor {
                label: Some(label),
                size: size as u64,
                usage: usage | BufferUsages::COPY_DST,
                mapped_at_creation: false,
            })
        };
        let uniforms = buffer("frame", scene.uniforms.len() * 4, BufferUsages::UNIFORM);
        let vertices = buffer("vertices", scene.vertices.len() * 4, BufferUsages::VERTEX);
        let instances = buffer("instances", scene.instances.len() * 4, BufferUsages::VERTEX);
        queue.write_buffer(&vertices, 0, cast_slice(&scene.vertices));

        let shader = device.create_shader_module(include_wgsl!("circuit.wgsl"));
        let vertex_layout = VertexBufferLayout {
            array_stride: VERTEX_BYTES,
            step_mode: VertexStepMode::Vertex,
            attributes: &vertex_attr_array![0 => Float32x3, 1 => Float32x3],
        };
        let instance_layout = VertexBufferLayout {
            array_stride: INSTANCE_BYTES,
            step_mode: VertexStepMode::Instance,
            attributes: &vertex_attr_array![2 => Float32x4, 3 => Float32x4, 4 => Float32x4, 5 => Float32x4, 6 => Float32x2],
        };
        let pipeline = device.create_render_pipeline(&RenderPipelineDescriptor {
            label: Some("circuit"),
            layout: None,
            vertex: VertexState {
                module: &shader,
                entry_point: Some("vs"),
                buffers: &[Some(vertex_layout), Some(instance_layout)],
                compilation_options: Default::default(),
            },
            fragment: Some(FragmentState {
                module: &shader,
                entry_point: Some("fs"),
                targets: &[Some(COLOR.into())],
                compilation_options: Default::default(),
            }),
            primitive: PrimitiveState::default(),
            depth_stencil: Some(DepthStencilState {
                format: DEPTH,
                depth_write_enabled: Some(true),
                depth_compare: Some(CompareFunction::Less),
                stencil: Default::default(),
                bias: Default::default(),
            }),
            multisample: Default::default(),
            multiview_mask: None,
            cache: None,
        });
        let group = device.create_bind_group(&BindGroupDescriptor {
            label: Some("frame"),
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[BindGroupEntry { binding: 0, resource: uniforms.as_entire_binding() }],
        });
        let texture = |label, format, usage| {
            device.create_texture(&TextureDescriptor {
                label: Some(label),
                size: SIZE,
                mip_level_count: 1,
                sample_count: 1,
                dimension: TextureDimension::D2,
                format,
                usage: usage | TextureUsages::RENDER_ATTACHMENT,
                view_formats: &[],
                texture_binding_view_dimension: None,
            })
        };
        let color = texture("color", COLOR, TextureUsages::COPY_SRC);
        let depth = texture("depth", DEPTH, TextureUsages::empty());
        Self {
            color_view: color.create_view(&Default::default()),
            depth_view: depth.create_view(&Default::default()),
            adapter: format!("{} ({:?})", info.name, info.backend),
            draws: scene.draws.clone(),
            device,
            queue,
            pipeline,
            group,
            uniforms,
            vertices,
            instances,
            color,
        }
    }

    /// Uploads one frame, draws it and waits for the GPU.
    pub fn draw(&self, scene: &Scene) {
        self.queue.write_buffer(&self.uniforms, 0, cast_slice(&scene.uniforms));
        self.queue.write_buffer(&self.instances, 0, cast_slice(&scene.instances));
        let mut encoder = self.device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_render_pass(&RenderPassDescriptor {
                label: Some("circuit"),
                color_attachments: &[Some(RenderPassColorAttachment {
                    view: &self.color_view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: Operations {
                        load: LoadOp::Clear(Color { r: 0.067, g: 0.063, b: 0.176, a: 1.0 }),
                        store: StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: Some(RenderPassDepthStencilAttachment {
                    view: &self.depth_view,
                    depth_ops: Some(Operations { load: LoadOp::Clear(1.0), store: StoreOp::Discard }),
                    stencil_ops: None,
                }),
                ..Default::default()
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &self.group, &[]);
            pass.set_vertex_buffer(0, self.vertices.slice(..));
            pass.set_vertex_buffer(1, self.instances.slice(..));
            for d in self.draws.chunks_exact(4) {
                pass.draw(d[0]..d[0] + d[1], d[2]..d[2] + d[3]);
            }
        }
        self.queue.submit([encoder.finish()]);
        self.wait();
    }

    /// Reads the color texture back as tightly packed RGB rows.
    pub fn read_rgb(&self) -> Vec<u8> {
        let stride = (WIDTH * 4).next_multiple_of(COPY_BYTES_PER_ROW_ALIGNMENT);
        let buffer = self.device.create_buffer(&BufferDescriptor {
            label: Some("readback"),
            size: u64::from(stride * HEIGHT),
            usage: BufferUsages::COPY_DST | BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });
        let mut encoder = self.device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(
            self.color.as_image_copy(),
            TexelCopyBufferInfo {
                buffer: &buffer,
                layout: TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(stride), rows_per_image: None },
            },
            SIZE,
        );
        self.queue.submit([encoder.finish()]);
        buffer.slice(..).map_async(MapMode::Read, |result| result.unwrap());
        self.wait();
        let data = buffer.slice(..).get_mapped_range().unwrap();
        data.chunks_exact(stride as usize)
            .flat_map(|row| row[..WIDTH as usize * 4].chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]))
            .collect()
    }

    fn wait(&self) {
        self.device.poll(PollType::wait_indefinitely()).unwrap();
    }
}
