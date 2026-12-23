//! Runs circuit.ts in one engine, headless. `run.ts` builds and compares every engine.
//!
//! circuit dump <frames> <out.bin> <out.ppm>
//! circuit update <warmup> <frames>
//! circuit render <warmup> <frames>
mod dump;
mod engine;
mod render;

use dump::Dump;
use engine::Engine;
use render::{HEIGHT, Renderer, WIDTH};
use std::io::Write;
use std::time::Instant;

const DT: f64 = 1.0 / 60.0;

/// Scripted input: left is 1, right is 2 and boost is 4. Each phase lasts 12 frames.
fn keys(frame: usize) -> u32 {
    [0, 4, 6, 2, 0, 1, 5, 4][frame / 12 % 8]
}

fn advance(engine: &mut Engine, frame: usize) {
    std::hint::black_box(engine.advance(frame as f64 * DT, DT, keys(frame)));
}

fn peak_rss_mib() -> f64 {
    let mut usage = unsafe { std::mem::zeroed::<libc::rusage>() };
    unsafe { libc::getrusage(libc::RUSAGE_SELF, &mut usage) };
    let unit = if cfg!(target_os = "macos") { 1.0 } else { 1024.0 };
    usage.ru_maxrss as f64 * unit / 1048576.0
}

/// Prints one JSON object with the distribution of per-frame microseconds.
fn report(mode: &str, init_ms: f64, mut micros: Vec<f64>, adapter: &str) {
    let mean = micros.iter().sum::<f64>() / micros.len() as f64;
    micros.sort_by(f64::total_cmp);
    let at = |q: f64| micros[((micros.len() - 1) as f64 * q).round() as usize];
    println!(
        "{{\"engine\":\"{}\",\"mode\":\"{mode}\",\"frames\":{},\"initMs\":{init_ms:.3},\"meanUs\":{mean:.3},\"p50Us\":{:.3},\"p95Us\":{:.3},\"p99Us\":{:.3},\"maxUs\":{:.3},\"peakRssMiB\":{:.2},\"adapter\":\"{adapter}\"}}",
        engine::NAME, micros.len(), at(0.5), at(0.95), at(0.99), at(1.0), peak_rss_mib(),
    );
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let number = |text: &str| text.parse::<usize>().expect("expected a frame count");

    let started = Instant::now();
    let mut engine = Engine::start();
    let init_ms = started.elapsed().as_secs_f64() * 1e3;

    match args[..] {
        ["dump", frames, bin, ppm] => {
            advance(&mut engine, 0);
            let mut dump = Dump::new(engine.scene());
            dump.push(engine.scene());
            for frame in 1..number(frames) {
                advance(&mut engine, frame);
                dump.push(engine.scene());
            }
            dump.write(bin);
            let renderer = Renderer::new(engine.scene());
            renderer.draw(engine.scene());
            let mut file = std::fs::File::create(ppm).unwrap();
            write!(file, "P6\n{WIDTH} {HEIGHT}\n255\n").unwrap();
            file.write_all(&renderer.read_rgb()).unwrap();
        }
        ["update", warmup, frames] => {
            let warmup = number(warmup);
            for frame in 0..warmup {
                advance(&mut engine, frame);
            }
            let mut micros = Vec::with_capacity(number(frames));
            for frame in warmup..warmup + number(frames) {
                let start = Instant::now();
                advance(&mut engine, frame);
                micros.push(start.elapsed().as_nanos() as f64 / 1e3);
            }
            assert_eq!(engine.scene().uploads as usize, warmup + micros.len());
            report("update", init_ms, micros, "");
        }
        ["render", warmup, frames] => {
            let warmup = number(warmup);
            advance(&mut engine, 0);
            let renderer = Renderer::new(engine.scene());
            for frame in 1..warmup {
                advance(&mut engine, frame);
                renderer.draw(engine.scene());
            }
            let mut micros = Vec::with_capacity(number(frames));
            for frame in warmup..warmup + number(frames) {
                let start = Instant::now();
                advance(&mut engine, frame);
                renderer.draw(engine.scene());
                micros.push(start.elapsed().as_nanos() as f64 / 1e3);
            }
            report("render", init_ms, micros, &renderer.adapter);
        }
        _ => panic!("usage: circuit dump <frames> <bin> <ppm> | update <warmup> <frames> | render <warmup> <frames>"),
    }
    engine.close();
}
