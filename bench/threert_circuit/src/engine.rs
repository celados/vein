//! One engine per binary behind the same three calls: `start`, `advance` and `close`.

/// Copies of the data that TypeScript hands to the host.
#[derive(Default)]
pub struct Scene {
    pub vertices: Vec<f32>,
    pub draws: Vec<u32>,
    pub uniforms: Vec<f32>,
    pub instances: Vec<f32>,
    pub uploads: u64,
}

impl Scene {
    #[cfg_attr(not(any(feature = "vein", feature = "tsn", feature = "jsc")), allow(dead_code))]
    fn define(&mut self, vertices: &[f32], draws: &[u32]) {
        self.vertices = vertices.to_vec();
        self.draws = draws.to_vec();
    }

    pub fn upload(&mut self, uniforms: &[f32], instances: &[f32]) {
        self.uniforms.clear();
        self.uniforms.extend_from_slice(uniforms);
        self.instances.clear();
        self.instances.extend_from_slice(instances);
        self.uploads += 1;
    }
}

pub use imp::{Engine, NAME};

#[cfg(any(feature = "vein", feature = "tsn"))]
mod imp {
    use super::Scene;
    use std::ffi::{CStr, c_char, c_int, c_void};

    #[cfg(feature = "vein")]
    pub const NAME: &str = "vein";
    #[cfg(feature = "tsn")]
    pub const NAME: &str = "tsn";

    #[repr(C)]
    struct Host {
        userdata: *mut c_void,
        define: unsafe extern "C" fn(*mut c_void, *const f32, usize, *const u32, usize) -> c_int,
        upload: unsafe extern "C" fn(*mut c_void, *const f32, usize, *const f32, usize) -> c_int,
    }

    #[cfg_attr(feature = "vein", link(name = "circuit", kind = "static"))]
    #[cfg_attr(feature = "tsn", link(name = "circuit", kind = "static"))]
    unsafe extern "C" {
        #[cfg_attr(feature = "vein", link_name = "vein_embed_init")]
        #[cfg_attr(feature = "tsn", link_name = "tsn_embed_init")]
        fn embed_init(host: *const Host) -> c_int;
        #[cfg_attr(feature = "vein", link_name = "vein_embed_step")]
        #[cfg_attr(feature = "tsn", link_name = "tsn_embed_step")]
        fn embed_step(pending: *mut c_int) -> c_int;
        #[cfg_attr(feature = "vein", link_name = "vein_embed_close")]
        #[cfg_attr(feature = "tsn", link_name = "tsn_embed_close")]
        fn embed_close() -> c_int;
        #[cfg_attr(feature = "vein", link_name = "vein_embed_last_error")]
        #[cfg_attr(feature = "tsn", link_name = "tsn_embed_last_error")]
        fn embed_last_error() -> *const c_char;
        #[cfg_attr(feature = "vein", link_name = "vein_export_advanceCircuit")]
        #[cfg_attr(feature = "tsn", link_name = "tsn_export_advanceCircuit")]
        fn advance_circuit(time: f64, dt: f64, keys: u32, out: *mut f64) -> c_int;
    }

    unsafe extern "C" fn define(
        ctx: *mut c_void,
        vertices: *const f32,
        vertex_len: usize,
        draws: *const u32,
        draw_len: usize,
    ) -> c_int {
        // The arrays are borrowed until this callback returns, so the scene copies them.
        unsafe {
            (*ctx.cast::<Scene>()).define(
                std::slice::from_raw_parts(vertices, vertex_len),
                std::slice::from_raw_parts(draws, draw_len),
            );
        }
        0
    }

    unsafe extern "C" fn upload(
        ctx: *mut c_void,
        uniforms: *const f32,
        uniform_len: usize,
        instances: *const f32,
        instance_len: usize,
    ) -> c_int {
        unsafe {
            (*ctx.cast::<Scene>()).upload(
                std::slice::from_raw_parts(uniforms, uniform_len),
                std::slice::from_raw_parts(instances, instance_len),
            );
        }
        0
    }

    fn check(status: c_int) {
        if status != 0 {
            // The runtime owns the message until the next call on this thread.
            let error = unsafe { CStr::from_ptr(embed_last_error()) };
            panic!("{NAME} status {status}: {}", error.to_string_lossy());
        }
    }

    pub struct Engine {
        scene: *mut Scene,
    }

    impl Engine {
        pub fn start() -> Self {
            let scene = Box::into_raw(Box::<Scene>::default());
            let host = Host { userdata: scene.cast(), define, upload };
            check(unsafe { embed_init(&host) });
            Self { scene }
        }

        pub fn advance(&mut self, time: f64, dt: f64, keys: u32) -> f64 {
            let (mut count, mut pending) = (0.0, 0);
            check(unsafe { advance_circuit(time, dt, keys, &mut count) });
            check(unsafe { embed_step(&mut pending) });
            count
        }

        pub fn scene(&self) -> &Scene {
            unsafe { &*self.scene }
        }

        pub fn close(self) {
            check(unsafe { embed_close() });
            drop(unsafe { Box::from_raw(self.scene) });
        }
    }
}

#[cfg(feature = "jsc")]
mod imp {
    use super::Scene;
    use std::cell::Cell;
    use std::ffi::{CString, c_char, c_int, c_void};
    use std::ptr::{null, null_mut};

    pub const NAME: &str = "jsc";
    const SOURCE: &str = include_str!(concat!(env!("OUT_DIR"), "/circuit.js"));

    type Ref = *mut c_void;
    type Callback = unsafe extern "C" fn(Ref, Ref, Ref, usize, *const Ref, *mut Ref) -> Ref;

    unsafe extern "C" {
        fn JSGlobalContextCreate(class: Ref) -> Ref;
        fn JSGlobalContextRelease(ctx: Ref);
        fn JSContextGetGlobalObject(ctx: Ref) -> Ref;
        fn JSStringCreateWithUTF8CString(text: *const c_char) -> Ref;
        fn JSStringGetUTF8CString(text: Ref, buffer: *mut c_char, size: usize) -> usize;
        fn JSEvaluateScript(ctx: Ref, script: Ref, this: Ref, url: Ref, line: c_int, exception: *mut Ref) -> Ref;
        fn JSObjectMakeFunctionWithCallback(ctx: Ref, name: Ref, callback: Callback) -> Ref;
        fn JSObjectSetProperty(ctx: Ref, object: Ref, name: Ref, value: Ref, attributes: u32, exception: *mut Ref);
        fn JSObjectGetProperty(ctx: Ref, object: Ref, name: Ref, exception: *mut Ref) -> Ref;
        fn JSObjectCallAsFunction(ctx: Ref, f: Ref, this: Ref, argc: usize, argv: *const Ref, exception: *mut Ref) -> Ref;
        fn JSObjectGetTypedArrayBytesPtr(ctx: Ref, object: Ref, exception: *mut Ref) -> *mut c_void;
        fn JSObjectGetTypedArrayLength(ctx: Ref, object: Ref, exception: *mut Ref) -> usize;
        fn JSValueMakeNumber(ctx: Ref, number: f64) -> Ref;
        fn JSValueMakeUndefined(ctx: Ref) -> Ref;
        fn JSValueToNumber(ctx: Ref, value: Ref, exception: *mut Ref) -> f64;
        fn JSValueToStringCopy(ctx: Ref, value: Ref, exception: *mut Ref) -> Ref;
    }

    thread_local! {
        static SCENE: Cell<*mut Scene> = const { Cell::new(null_mut()) };
    }

    fn js_string(text: &str) -> Ref {
        let text = CString::new(text).unwrap();
        unsafe { JSStringCreateWithUTF8CString(text.as_ptr()) }
    }

    /// Borrows the elements of a typed array argument for the duration of a callback.
    unsafe fn elements<'a, T>(ctx: Ref, value: Ref) -> &'a [T] {
        unsafe {
            let data = JSObjectGetTypedArrayBytesPtr(ctx, value, null_mut());
            std::slice::from_raw_parts(data.cast(), JSObjectGetTypedArrayLength(ctx, value, null_mut()))
        }
    }

    unsafe extern "C" fn define(ctx: Ref, _: Ref, _: Ref, _: usize, args: *const Ref, _: *mut Ref) -> Ref {
        unsafe {
            (*SCENE.get()).define(elements(ctx, *args), elements(ctx, *args.add(1)));
            JSValueMakeUndefined(ctx)
        }
    }

    unsafe extern "C" fn upload(ctx: Ref, _: Ref, _: Ref, _: usize, args: *const Ref, _: *mut Ref) -> Ref {
        unsafe {
            (*SCENE.get()).upload(elements(ctx, *args), elements(ctx, *args.add(1)));
            JSValueMakeUndefined(ctx)
        }
    }

    pub struct Engine {
        ctx: Ref,
        advance: Ref,
        scene: *mut Scene,
    }

    impl Engine {
        pub fn start() -> Self {
            let scene = Box::into_raw(Box::<Scene>::default());
            SCENE.set(scene);
            unsafe {
                let ctx = JSGlobalContextCreate(null_mut());
                let global = JSContextGetGlobalObject(ctx);
                for (name, callback) in [("defineCircuit", define as Callback), ("uploadCircuit", upload)] {
                    let name = js_string(name);
                    let function = JSObjectMakeFunctionWithCallback(ctx, name, callback);
                    JSObjectSetProperty(ctx, global, name, function, 0, null_mut());
                }
                let mut exception = null_mut();
                JSEvaluateScript(ctx, js_string(SOURCE), null_mut(), null_mut(), 1, &mut exception);
                check(ctx, exception);
                let advance = JSObjectGetProperty(ctx, global, js_string("advanceCircuit"), null_mut());
                Self { ctx, advance, scene }
            }
        }

        pub fn advance(&mut self, time: f64, dt: f64, keys: u32) -> f64 {
            let ctx = self.ctx;
            let mut exception = null_mut();
            unsafe {
                let args = [time, dt, f64::from(keys)].map(|n| JSValueMakeNumber(ctx, n));
                let count = JSObjectCallAsFunction(ctx, self.advance, null_mut(), 3, args.as_ptr(), &mut exception);
                check(ctx, exception);
                JSValueToNumber(ctx, count, null_mut())
            }
        }

        pub fn scene(&self) -> &Scene {
            unsafe { &*self.scene }
        }

        pub fn close(self) {
            unsafe {
                JSGlobalContextRelease(self.ctx);
                drop(Box::from_raw(self.scene));
            }
        }
    }

    fn check(ctx: Ref, exception: Ref) {
        if exception.cast_const() != null() {
            let mut text = [0u8; 1024];
            let n = unsafe {
                let message = JSValueToStringCopy(ctx, exception, null_mut());
                JSStringGetUTF8CString(message, text.as_mut_ptr().cast(), text.len())
            };
            panic!("jsc: {}", String::from_utf8_lossy(&text[..n.saturating_sub(1)]));
        }
    }
}

/// Replays a dump, which measures the host and GPU cost without any engine.
#[cfg(not(any(feature = "vein", feature = "tsn", feature = "jsc")))]
mod imp {
    use super::Scene;
    use crate::dump::Dump;

    pub const NAME: &str = "baseline";

    pub struct Engine {
        dump: Dump,
        next: usize,
        scene: Scene,
    }

    impl Engine {
        pub fn start() -> Self {
            let path = std::env::var("CIRCUIT_REPLAY").expect("set CIRCUIT_REPLAY to a dump");
            let dump = Dump::read(&path);
            let mut scene = Scene::default();
            scene.define(&dump.vertices, &dump.draws);
            Self { dump, next: 0, scene }
        }

        pub fn advance(&mut self, _: f64, _: f64, _: u32) -> f64 {
            let (uniforms, instances) = self.dump.frame(self.next);
            self.next = (self.next + 1) % self.dump.frame_count();
            self.scene.upload(uniforms, instances);
            0.0
        }

        pub fn scene(&self) -> &Scene {
            &self.scene
        }

        pub fn close(self) {}
    }
}
