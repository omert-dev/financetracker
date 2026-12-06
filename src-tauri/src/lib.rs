mod secrets;

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            secrets::set_secret,
            secrets::has_secret,
            secrets::delete_secret
        ])
        .run(tauri::generate_context!())
        .expect("error while running Ledger");
}
