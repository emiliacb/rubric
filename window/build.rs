//! Builds the core and links it.
use std::path::Path;
use std::process::Command;

fn main() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let out = std::env::var("OUT_DIR").unwrap();
    for folder in ["core", "editor", "plugins"] {
        println!("cargo:rerun-if-changed={}", root.join(folder).display());
    }
    let built = Command::new("blood").current_dir(root).args(["build", "editor", "--release", "--emit", "staticlib", "-o", &format!("{out}/librubric.a")]).status();
    assert!(built.expect("blood is not in the PATH").success());
    println!("cargo:rustc-link-search=native={out}");
    println!("cargo:rustc-link-lib=static=rubric");
}
