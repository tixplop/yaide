#![allow(dead_code)]
pub mod lsp;
pub mod mcp;

/// Attend que la surveillance ait fini `n` passes de plus : après deux passes, une passe entière
/// a commencé après l'appel (10 s au plus).
pub fn attendre_passes(passes: &std::sync::atomic::AtomicUsize, n: usize) {
    use std::sync::atomic::Ordering::SeqCst;
    let but = passes.load(SeqCst) + n;
    for _ in 0..1000 {
        if passes.load(SeqCst) >= but {
            return;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    panic!("la surveillance n'a pas fini {n} passes en 10 s");
}
