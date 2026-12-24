use std::{env, fs, path::Path, path::PathBuf, process::Command};

fn main() {
    println!("cargo::rerun-if-changed=circuit.ts");
    for name in ["VEIN", "VEIN_WORKSPACE", "TSN", "TSN_HOME"] {
        println!("cargo::rerun-if-env-changed={name}");
    }
    let out = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    if env::var_os("CARGO_FEATURE_JSC").is_some() {
        strip_types(&out);
        println!("cargo::rustc-link-lib=framework=JavaScriptCore");
    }
    if env::var_os("CARGO_FEATURE_VEIN").is_some() {
        link_archive(&out, "vein", "VEIN");
    }
    if env::var_os("CARGO_FEATURE_TSN").is_some() {
        link_archive(&out, "tsn", "TSN");
    }
}

/// Builds `circuit.ts` with an AOT compiler and forwards the linker flags that it prints.
fn link_archive(out: &Path, prefix: &str, compiler: &str) {
    let program = env::var(compiler).unwrap_or_else(|_| prefix.into());
    if Path::new(&program).is_file() {
        println!("cargo::rerun-if-changed={program}");
    }
    let archive = out.canonicalize().unwrap().join("libcircuit.a");
    let build = Command::new(&program)
        .args(["build", "--staticlib", "-v"])
        .arg(Path::new("circuit.ts").canonicalize().unwrap())
        .arg("-o")
        .arg(&archive)
        .current_dir(out)
        .output()
        .unwrap_or_else(|e| panic!("set {compiler} to the {prefix} executable: {e}"));
    let log = String::from_utf8_lossy(&build.stderr);
    assert!(build.status.success(), "{prefix} failed: {log}");

    // The Rust declarations in src/engine.rs must match the generated interface.
    let header = fs::read_to_string(archive.with_extension("h")).unwrap();
    for callback in [
        "(*host_defineCircuit)(void *userdata, const float *",
        "(*host_uploadCircuit)(void *userdata, const float *",
    ] {
        assert!(header.contains(callback), "{prefix}: missing callback {callback}");
    }
    let export = format!("int {prefix}_export_advanceCircuit(double ");
    assert!(header.contains(&export), "{prefix}: missing {export}");

    println!("cargo::rustc-link-search=native={}", out.display());
    println!("cargo::rustc-link-lib=static=circuit");
    let marker = format!("{prefix}: link the host with {} followed by ", archive.display());
    let flags = log
        .lines()
        .find_map(|line| line.strip_prefix(&marker))
        .expect("missing host linker flags");
    for flag in flags.split_ascii_whitespace() {
        println!("cargo::rustc-link-arg={flag}");
    }
}

/// JavaScriptCore runs the same file after type stripping, as a classic script.
fn strip_types(out: &Path) {
    let program = "const t = new Bun.Transpiler({ loader: 'ts', target: 'browser' });\
        const js = t.transformSync(await Bun.file('circuit.ts').text());\
        await Bun.write(process.argv[1], js.replace(/^export (?=function )/gm, ''));";
    let status = Command::new("bun")
        .args(["-e", program])
        .arg(out.join("circuit.js"))
        .status()
        .expect("install bun to strip types for JavaScriptCore");
    assert!(status.success(), "type stripping failed");
}
