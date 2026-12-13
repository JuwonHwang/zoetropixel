fn main() {
    zpx_engine::cli::run(std::env::args().skip(1).collect());
}
