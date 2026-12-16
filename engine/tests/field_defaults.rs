// The studio's field tables take the material kinds and the engine's defaults from src/app/studio/engine-fields.json,
// generated from spec::studio_fields. Run with ZPX_WRITE_FIELDS=1 to write it again after one of them changes.
#[test]
fn studio_fields_file_is_current() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/app/studio/engine-fields.json");
    let now = serde_json::to_string_pretty(&zpx_engine::spec::studio_fields()).unwrap() + "\n";
    if std::env::var_os("ZPX_WRITE_FIELDS").is_some() {
        std::fs::write(path, &now).unwrap();
    }
    let file = std::fs::read_to_string(path).unwrap_or_default();
    assert!(file.replace("\r\n", "\n") == now, "src/app/studio/engine-fields.json is out of date: run ZPX_WRITE_FIELDS=1 cargo test --test field_defaults");
}
