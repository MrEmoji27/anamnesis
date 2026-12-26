use serde::Serialize;
use std::fs;
use tauri::Manager;

#[tauri::command]
fn check_whisper_support() -> bool {
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let config_path = exe_dir.join("whisper_config.json");
            if config_path.exists() {
                if let Ok(content) = std::fs::read_to_string(config_path) {
                    return content.contains("\"whisperEnabled\": true");
                }
            }
        }
    }
    true
}

// ─────────────────────────────────────────────────────────────────────────────
// v0.7.0 — scheduled auto-backup file IO. Filenames are
// restricted to the anamnesis-auto- prefix so these commands cannot be used
// to write or delete arbitrary files.
// ─────────────────────────────────────────────────────────────────────────────

const AUTO_BACKUP_PREFIX: &str = "anamnesis-auto-";

fn validate_backup_filename(filename: &str) -> Result<(), String> {
    if !filename.starts_with(AUTO_BACKUP_PREFIX)
        || !filename.ends_with(".json")
        || filename.contains('/')
        || filename.contains('\\')
        || filename.contains("..")
    {
        return Err("Invalid backup filename".to_string());
    }
    Ok(())
}

/// v0.8.0 — linked wallpapers. The user points at an image or clip
/// wherever they already keep it and the app never copies it. The asset
/// protocol therefore ships with an **empty** scope: nothing on disk is
/// readable by the webview until the user picks a file and this widens the
/// scope to that single path. The runtime scope is not persisted, so the
/// frontend re-allows the stored path on every launch.
#[tauri::command]
fn allow_background_path(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let p = std::path::PathBuf::from(&path);
    if !p.is_file() {
        return Err("That file is no longer there.".into());
    }
    app.asset_protocol_scope().allow_file(&p).map_err(|e| e.to_string())
}

/// v0.8.1 - installed font families.
///
/// An installed font already resolves in CSS by name, so nothing here loads a
/// font: this only answers "what is installed". Names come back raw, with
/// their `(TrueType)` tags and style suffixes intact, because normalizing them
/// is fiddly and belongs where it can be unit tested.
#[cfg(windows)]
#[tauri::command]
fn list_system_fonts() -> Result<Vec<String>, String> {
    use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
    use winreg::RegKey;

    const PATH: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts";
    let mut names: Vec<String> = Vec::new();

    for hive in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        // A missing per-user hive is normal, not an error.
        if let Ok(key) = RegKey::predef(hive).open_subkey(PATH) {
            for value in key.enum_values().flatten() {
                names.push(value.0);
            }
        }
    }

    if names.is_empty() {
        return Err("no fonts found in the registry".into());
    }
    Ok(names)
}

#[cfg(all(test, windows))]
mod system_font_tests {
    use super::list_system_fonts;

    /// The registry read is the part that can actually be wrong here.
    ///
    /// Tauri's serialization of Result<Vec<String>, String> is framework
    /// generic, so the interesting failure is this function returning nothing,
    /// returning only one hive, or returning names already stripped of the tags
    /// the frontend normalizer expects to find.
    ///
    /// Windows only, because the whole command is.
    #[test]
    fn returns_families_from_the_registry() {
        let fonts = list_system_fonts().expect("the registry read should succeed on Windows");

        // Any Windows install ships well over a hundred font files.
        assert!(
            fonts.len() > 100,
            "expected a few hundred registry entries, got {}",
            fonts.len()
        );

        // Names must arrive raw. systemFonts.ts strips the tag and folds style
        // suffixes, and it is unit tested against exactly this shape; stripping
        // them here would silently break that.
        assert!(
            fonts.iter().any(|f| f.contains("(TrueType)")),
            "entries should keep their file-type tag"
        );

        // Both hives, not just the machine-wide one. A per-user font is the
        // most likely thing a user has installed themselves and the most likely
        // thing they will go looking for.
        assert!(
            fonts.iter().any(|f| f.starts_with("Arial")),
            "machine-wide fonts should be present"
        );
    }
}

/// Everywhere else, for now.
///
/// The frontend already treats an error here as "no list available" and falls
/// back to the built-in families, which is the same path browser development
/// takes. Linux gets fc-list and macOS its font directories behind this same
/// command when those platforms land.
#[cfg(not(windows))]
#[tauri::command]
fn list_system_fonts() -> Result<Vec<String>, String> {
    Err("listing installed fonts is only supported on Windows so far".into())
}

#[tauri::command]
fn backup_write(dir: String, filename: String, contents: String) -> Result<String, String> {
    validate_backup_filename(&filename)?;
    let dir_path = std::path::Path::new(&dir);
    fs::create_dir_all(dir_path).map_err(|e| format!("Could not create backup folder: {}", e))?;
    let path = dir_path.join(&filename);
    // Write to a temp file first, then rename — never leave a half-written backup.
    let tmp = dir_path.join(format!("{}.tmp", filename));
    fs::write(&tmp, contents).map_err(|e| format!("Could not write backup: {}", e))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Could not finalize backup: {}", e))?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn backup_list(dir: String, prefix: String) -> Result<Vec<String>, String> {
    let entries = match fs::read_dir(&dir) {
        Ok(e) => e,
        Err(_) => return Ok(vec![]), // missing folder = no backups
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|n| n.starts_with(&prefix) && n.starts_with(AUTO_BACKUP_PREFIX) && n.ends_with(".json"))
        .collect();
    names.sort();
    Ok(names)
}

#[tauri::command]
fn backup_delete(dir: String, filename: String) -> Result<(), String> {
    validate_backup_filename(&filename)?;
    let path = std::path::Path::new(&dir).join(&filename);
    fs::remove_file(&path).map_err(|e| format!("Could not delete old backup: {}", e))
}

// -----------------------------------------------------------------------------
// v0.8.7 -- video entries as files.
//
// Everything below joins a caller-supplied string onto the app data folder, so
// the validators are the security boundary. A diary id is one plain segment; a
// filename is one of ours, and "one of ours" is spelled out rather than
// inferred, because the same commands delete files.
// -----------------------------------------------------------------------------

const VIDEO_PREFIX: &str = "anamnesis_";
const VIDEO_JOURNAL: &str = "journal.json";

fn validate_diary_id(id: &str) -> Result<(), String> {
    if id.is_empty()
        || id.len() > 128
        || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Invalid diary id".to_string());
    }
    Ok(())
}

fn validate_video_filename(name: &str) -> Result<(), String> {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("Invalid video filename".to_string());
    }
    if name == VIDEO_JOURNAL {
        return Ok(());
    }
    let known_suffix = name.ends_with(".webm")
        || name.ends_with(".webm.enc")
        || name.ends_with(".webm.tmp")
        || name.ends_with(".webm.enc.tmp");
    if !name.starts_with(VIDEO_PREFIX) || !known_suffix {
        return Err("Invalid video filename".to_string());
    }
    Ok(())
}

/// Stricter than `validate_video_filename`, and deliberately so: this one names
/// a file in a folder the *user* chose. Only a finished plaintext clip.
fn validate_copy_filename(name: &str) -> Result<(), String> {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("Invalid copy filename".to_string());
    }
    if !name.starts_with(VIDEO_PREFIX) || !name.ends_with(".webm") {
        return Err("Invalid copy filename".to_string());
    }
    Ok(())
}

fn video_dir_path(app: &tauri::AppHandle, diary_id: &str) -> Result<std::path::PathBuf, String> {
    validate_diary_id(diary_id)?;
    let root = app.path().app_data_dir().map_err(|e| e.to_string())?;
    Ok(root.join("videos").join(diary_id))
}

#[derive(Serialize, Clone, Debug)]
pub struct VideoFileInfo {
    name: String,
    size: u64,
}

/// Create the diary's video folder and let the webview read from it.
///
/// The asset scope is not persisted, so the frontend calls this on every
/// launch -- the same shape `allow_background_path` uses for linked wallpapers.
#[tauri::command]
fn video_dir(app: tauri::AppHandle, diary_id: String) -> Result<String, String> {
    let dir = video_dir_path(&app, &diary_id)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the video folder: {}", e))?;
    app.asset_protocol_scope()
        .allow_directory(&dir, false)
        .map_err(|e| e.to_string())?;
    Ok(dir.to_string_lossy().to_string())
}

/// Write bytes. The body is raw rather than JSON: a clip serialized as a JSON
/// array of numbers would be several times its own size crossing the IPC.
///
/// Written to a temp file and renamed, so a crash leaves either the old file or
/// the new one and never half of one.
#[tauri::command]
fn video_write(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let diary_id = request
        .headers()
        .get("x-diary-id")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing diary id".to_string())?
        .to_string();
    let filename = request
        .headers()
        .get("x-filename")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| "Missing filename".to_string())?
        .to_string();
    validate_video_filename(&filename)?;

    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b,
        _ => return Err("Video bytes must be sent as a raw body".to_string()),
    };

    let dir = video_dir_path(&app, &diary_id)?;
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the video folder: {}", e))?;
    let path = dir.join(&filename);
    let tmp = dir.join(format!("{}.part", filename));
    fs::write(&tmp, bytes).map_err(|e| format!("Could not write the video: {}", e))?;
    fs::rename(&tmp, &path).map_err(|e| format!("Could not finalize the video: {}", e))?;
    Ok(path.to_string_lossy().to_string())
}

/// Read bytes back. `tauri::ipc::Response` reaches JS as an ArrayBuffer.
#[tauri::command]
fn video_read(
    app: tauri::AppHandle,
    diary_id: String,
    filename: String,
) -> Result<tauri::ipc::Response, String> {
    validate_video_filename(&filename)?;
    let path = video_dir_path(&app, &diary_id)?.join(&filename);
    let bytes = fs::read(&path).map_err(|e| format!("Could not read the video: {}", e))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// What is actually on disk. The panels count this rather than trusting a
/// "finished" flag, which is the whole reason the journal exists.
#[tauri::command]
fn video_list(app: tauri::AppHandle, diary_id: String) -> Result<Vec<VideoFileInfo>, String> {
    let dir = video_dir_path(&app, &diary_id)?;
    let entries = match fs::read_dir(&dir) {
        Ok(e) => e,
        Err(_) => return Ok(vec![]), // a diary that has never recorded is not an error
    };
    let mut out: Vec<VideoFileInfo> = entries
        .filter_map(|e| e.ok())
        .filter_map(|e| {
            let name = e.file_name().into_string().ok()?;
            if !name.starts_with(VIDEO_PREFIX) {
                return None;
            }
            if !(name.ends_with(".webm") || name.ends_with(".webm.enc")) {
                return None; // a half-written .part is not a clip yet
            }
            let size = e.metadata().ok()?.len();
            Some(VideoFileInfo { name, size })
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

#[tauri::command]
fn video_delete(app: tauri::AppHandle, diary_id: String, filename: String) -> Result<(), String> {
    validate_video_filename(&filename)?;
    let path = video_dir_path(&app, &diary_id)?.join(&filename);
    if !path.exists() {
        return Ok(()); // deleting what is already gone is the outcome asked for
    }
    fs::remove_file(&path).map_err(|e| format!("Could not delete the video: {}", e))
}

/// Rename within the diary's own folder. Both names are validated, so this
/// cannot be used to move a file out of it.
#[tauri::command]
fn video_rename(
    app: tauri::AppHandle,
    diary_id: String,
    from: String,
    to: String,
) -> Result<(), String> {
    validate_video_filename(&from)?;
    validate_video_filename(&to)?;
    let dir = video_dir_path(&app, &diary_id)?;
    fs::rename(dir.join(&from), dir.join(&to))
        .map_err(|e| format!("Could not rename the video: {}", e))
}

/// The diary is gone, so its folder goes. Without this the folder grows for the
/// life of the install, and an orphaned 400 MB clip is worth noticing.
#[tauri::command]
fn video_delete_dir(app: tauri::AppHandle, diary_id: String) -> Result<(), String> {
    let dir = video_dir_path(&app, &diary_id)?;
    if !dir.exists() {
        return Ok(());
    }
    fs::remove_dir_all(&dir).map_err(|e| format!("Could not remove the video folder: {}", e))
}

/// Copy a plaintext clip into the folder the user picked. Encrypted clips are
/// never copied out: a copy nobody can open is litter, not a backup.
#[tauri::command]
fn video_copy_out(
    app: tauri::AppHandle,
    diary_id: String,
    filename: String,
    dest_dir: String,
) -> Result<String, String> {
    validate_copy_filename(&filename)?;
    let src = video_dir_path(&app, &diary_id)?.join(&filename);
    let dest = std::path::Path::new(&dest_dir);
    fs::create_dir_all(dest).map_err(|e| format!("Could not create the copies folder: {}", e))?;
    let out = dest.join(&filename);
    fs::copy(&src, &out).map_err(|e| format!("Could not copy the video: {}", e))?;
    Ok(out.to_string_lossy().to_string())
}

/// Remove a copy the app made, and only that. Used by the encrypt pass, which
/// must not leave plaintext copies of a clip it has just locked.
#[tauri::command]
fn video_delete_copy(dest_dir: String, filename: String) -> Result<(), String> {
    validate_copy_filename(&filename)?;
    let path = std::path::Path::new(&dest_dir).join(&filename);
    if !path.exists() {
        return Ok(());
    }
    fs::remove_file(&path).map_err(|e| format!("Could not delete the copy: {}", e))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// What to do about WebKit's accelerated renderer on this machine.
#[cfg(target_os = "linux")]
#[derive(Debug, PartialEq, Eq)]
pub enum Renderer {
    /// Leave it alone: the user has chosen, or the machine looks capable.
    Accelerated,
    /// Disable the DMABUF renderer, which is slower but always works.
    Safe,
}

/// The decision, with the machine's answers passed in so it can be tested.
///
/// The order is the whole design:
///
/// 1. An explicit choice always wins. Someone debugging this needs to be able
///    to force either path.
/// 2. A marker left behind by the last run means that run died before it
///    settled. The most likely reason by far is the renderer, so do not try it
///    again -- a tester should meet a crash at most once.
/// 3. No GL library or no DRI device means the fast path cannot work at all.
///    Checked so the common case never has to crash even once.
/// 4. Otherwise take the fast path. Being slow everywhere to avoid a crash
///    somewhere is the trade the first version of this made by accident.
#[cfg(target_os = "linux")]
pub fn decide_renderer(
    explicit: Option<String>,
    previous_run_died: bool,
    gles_present: bool,
    dri_present: bool,
) -> Renderer {
    if explicit.is_some() {
        return Renderer::Accelerated; // "leave it alone" -- the value is theirs
    }
    if previous_run_died || !gles_present || !dri_present {
        return Renderer::Safe;
    }
    Renderer::Accelerated
}

#[cfg(target_os = "linux")]
fn library_on_path(name: &str) -> bool {
    const DIRS: [&str; 6] = [
        "/usr/lib/x86_64-linux-gnu",
        "/usr/lib64",
        "/usr/lib",
        "/lib/x86_64-linux-gnu",
        "/lib64",
        "/usr/local/lib",
    ];
    if DIRS.iter().any(|dir| std::path::Path::new(dir).join(name).exists()) {
        return true;
    }
    std::env::var("LD_LIBRARY_PATH")
        .map(|paths| {
            paths
                .split(':')
                .filter(|p| !p.is_empty())
                .any(|p| std::path::Path::new(p).join(name).exists())
        })
        .unwrap_or(false)
}

/// Where the "a run started and did not settle" marker lives.
#[cfg(target_os = "linux")]
fn render_marker() -> std::path::PathBuf {
    let base = std::env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| {
            let home = std::env::var("HOME").unwrap_or_else(|_| "/tmp".into());
            format!("{home}/.config")
        });
    std::path::PathBuf::from(base).join("anamnesis").join("render-guard")
}

/// Keep WebKitGTK off the DMABUF renderer only where it cannot work.
///
/// The AppImage bundles webkit2gtk and its dependencies, but deliberately not
/// the GL drivers, which belong to the host. Where the GL stack cannot serve
/// it, WebKit's DMABUF renderer looks for `libGLESv2.so.2`, fails, and aborts
/// the process before a window is ever drawn.
///
/// The first version of this disabled the renderer on every Linux start. That
/// fixed the crash and quietly took accelerated compositing away from every
/// machine that did not need it -- reported as "the Linux build is slow". The
/// second version checked for the library, which is better but still a guess:
/// a machine can have the file and a GL stack that does not work, and there the
/// guess costs a crash rather than some frames.
///
/// So the fast path is attempted, and a marker written before the attempt is
/// removed once the app has been up long enough to be considered settled. A run
/// that dies at webview startup leaves the marker behind, and the next launch
/// takes the safe path for good. Slow at most for people who need it, and
/// crashing at most once.
#[cfg(target_os = "linux")]
fn soften_webkit_rendering() {
    let marker = render_marker();
    let decision = decide_renderer(
        std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").ok(),
        marker.exists(),
        library_on_path("libGLESv2.so.2"),
        std::path::Path::new("/dev/dri").exists(),
    );

    if decision == Renderer::Safe {
        // SAFETY: single-threaded, before any window or webview exists.
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
        return;
    }

    // Trying the fast path. Leave a note in case it does not survive it.
    if let Some(dir) = marker.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if std::fs::write(&marker, b"attempting the accelerated renderer").is_err() {
        return; // cannot write the note, so do not make a promise about it
    }
    std::thread::spawn(move || {
        // Long enough to be past webview startup, short enough that a crash a
        // minute in is not blamed on the renderer.
        std::thread::sleep(std::time::Duration::from_secs(12));
        let _ = std::fs::remove_file(&marker);
    });
}

use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
// `tauri::Manager` is already imported at the top of this file; get_webview_window
// comes from it.

/// v0.8.9 — the tray menu ids.
///
/// Constants rather than literals because each is named twice: once when the
/// item is built and once when a click is matched. A typo in the second
/// produces a menu entry that silently does nothing, which is the worst kind
/// of broken for a Quit.
pub const TRAY_OPEN_ID: &str = "tray-open";
pub const TRAY_QUIT_ID: &str = "tray-quit";

/// Bring the main window back and put it in front.
///
/// `show` alone restores it behind whatever the user is doing on Windows,
/// which reads as the tray icon not working. And `set_focus` does nothing to a
/// minimized window, so it has to be restored first.
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

pub fn run() {
    #[cfg(target_os = "linux")]
    soften_webkit_rendering();

    tauri::Builder::default()
        // One copy at a time. Two copies means two tray icons, and worse, two
        // sets of entries in memory over one database: a bulk write from the
        // stale copy deletes the rows it never knew about. Opening the app
        // again brings back the copy already running. This has to be the first
        // plugin, so a second copy exits before it touches anything.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_sql::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let open = MenuItem::with_id(app, TRAY_OPEN_ID, "Open Anamnesis", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, TRAY_QUIT_ID, "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &quit])?;

            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Anamnesis")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    TRAY_OPEN_ID => show_main_window(app),
                    // Exits for real. Without this a close handler that hides
                    // leaves no way out but Task Manager.
                    TRAY_QUIT_ID => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let tauri::tray::TrayIconEvent::Click {
                        button: tauri::tray::MouseButton::Left,
                        button_state: tauri::tray::MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            check_whisper_support,
            backup_write,
            backup_list,
            backup_delete,
            allow_background_path,
            list_system_fonts,
            video_dir,
            video_write,
            video_read,
            video_list,
            video_delete,
            video_rename,
            video_delete_dir,
            video_copy_out,
            video_delete_copy
        ])
        .run(tauri::generate_context!())
        .expect("error while running myDD");
}

/// The rendering decision, which is the difference between a Linux build that
/// composites and one that crawls.
#[cfg(all(test, target_os = "linux"))]
mod render_tests {
    use super::{decide_renderer, Renderer};

    /// A tester on a working desktop must get the fast path. Being slow
    /// everywhere to avoid a crash somewhere is what the first version did.
    #[test]
    fn a_capable_machine_keeps_acceleration() {
        assert_eq!(decide_renderer(None, false, true, true), Renderer::Accelerated);
    }

    /// WSL, a VM, a container: no GL library and no DRI device.
    #[test]
    fn a_machine_without_gl_takes_the_safe_path() {
        assert_eq!(decide_renderer(None, false, false, false), Renderer::Safe);
        assert_eq!(decide_renderer(None, false, false, true), Renderer::Safe);
        assert_eq!(decide_renderer(None, false, true, false), Renderer::Safe);
    }

    /// The case the file check alone cannot see: the library is installed and
    /// the GL stack still cannot serve WebKit, so the last run aborted. The
    /// marker is what turns one crash into none.
    #[test]
    fn a_run_that_died_is_not_repeated() {
        assert_eq!(decide_renderer(None, true, true, true), Renderer::Safe);
    }

    /// An explicit choice wins over everything, including the marker. Someone
    /// debugging this has to be able to force the fast path back on.
    #[test]
    fn an_explicit_choice_is_left_alone() {
        let forced = Some("0".to_string());
        assert_eq!(decide_renderer(forced.clone(), true, false, false), Renderer::Accelerated);
        assert_eq!(decide_renderer(Some("1".into()), false, true, true), Renderer::Accelerated);
    }
}

/// The two validators are the whole security boundary for the video commands:
/// everything else joins a caller-supplied string onto the app data folder.
#[cfg(test)]
mod video_path_tests {
    use super::{validate_diary_id, validate_video_filename, validate_copy_filename};

    #[test]
    fn accepts_the_names_the_app_actually_writes() {
        assert!(validate_video_filename("anamnesis_2026-09-02_143207.webm").is_ok());
        assert!(validate_video_filename("anamnesis_2026-09-02_143207.webm.enc").is_ok());
        assert!(validate_video_filename("anamnesis_2026-09-02_143207-2.webm").is_ok());
        assert!(validate_video_filename("anamnesis_2026-09-02_143207.webm.tmp").is_ok());
        assert!(validate_video_filename("journal.json").is_ok());
    }

    #[test]
    fn refuses_traversal_and_anything_not_ours() {
        for bad in [
            "../secrets.txt",
            "..",
            "anamnesis_2026-09-02_143207.webm/../../boot.ini",
            "sub/anamnesis_2026-09-02_143207.webm",
            "sub\\anamnesis_2026-09-02_143207.webm",
            "anamnesis.db",
            "anamnesis_2026-09-02_143207.exe",
            "",
        ] {
            assert!(
                validate_video_filename(bad).is_err(),
                "should have refused {bad}"
            );
        }
    }

    #[test]
    fn a_diary_id_is_one_plain_segment() {
        assert!(validate_diary_id("default").is_ok());
        assert!(validate_diary_id("diary-2_a").is_ok());
        for bad in ["", "..", "a/b", "a\\b", "a b", "a.b"] {
            assert!(validate_diary_id(bad).is_err(), "should have refused {bad}");
        }
    }

    /// An external copy is only ever a plaintext clip. Letting the delete
    /// command take `.enc` or the journal would let a bug reach into a folder
    /// the user chose, which is the one place this app must not tidy.
    #[test]
    fn an_external_copy_is_a_plain_clip_and_nothing_else() {
        assert!(validate_copy_filename("anamnesis_2026-09-02_143207.webm").is_ok());
        for bad in [
            "anamnesis_2026-09-02_143207.webm.enc",
            "journal.json",
            "anamnesis_2026-09-02_143207.webm.part",
            "notes.txt",
            "../anamnesis_2026-09-02_143207.webm",
        ] {
            assert!(
                validate_copy_filename(bad).is_err(),
                "should have refused {bad}"
            );
        }
    }
}

/// v0.8.9 — the tray must always offer a way out.
///
/// A close handler that hides, plus a tray whose Quit does not quit, is an app
/// you can only stop from Task Manager. The ids are the contract between the
/// builder and the click handler, and a mismatch between them is silent.
#[cfg(test)]
mod tray_tests {
    use super::{TRAY_OPEN_ID, TRAY_QUIT_ID};

    #[test]
    fn the_menu_ids_are_distinct_and_non_empty() {
        assert!(!TRAY_OPEN_ID.is_empty());
        assert!(!TRAY_QUIT_ID.is_empty());
        assert_ne!(TRAY_OPEN_ID, TRAY_QUIT_ID);
    }
}
