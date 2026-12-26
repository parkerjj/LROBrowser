use std::{
    path::{Path, PathBuf},
    sync::Arc,
    time::{Duration, Instant},
};

use minisign::PublicKey;
use reqwest::{Client, StatusCode, header};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Wry, async_runtime, plugin::PluginHandle};
use tempfile::{Builder as TempFileBuilder, TempPath};
use tokio::{fs, io::AsyncWriteExt, sync::Mutex};

use crate::android_update_package::{
    ANDROID_FEED, AndroidRelease, MAX_MANIFEST_BYTES, UpdateError, parse_public_key, read_manifest,
};

const UPDATE_DIRECTORY: &str = "android-updates";
const CHECK_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);
const DEFERRED_CHECK_INTERVAL: Duration = Duration::from_secs(15);

struct AndroidUpdater {
    last_check: Arc<Mutex<Option<Instant>>>,
    client: Client,
    installer: PluginHandle<Wry>,
    key: PublicKey,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AndroidStatus {
    version_code: u32,
    sdk: u32,
    foreground: bool,
    cache_dir: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallPackage<'a> {
    file_name: &'a str,
    version: &'a str,
    version_code: u32,
}

#[derive(Deserialize)]
struct InstallResult {
    launched: bool,
}

#[derive(Default, Deserialize)]
struct PromptResult {
    confirmed: bool,
    presented: bool,
}

enum CheckOutcome {
    Deferred,
    Busy,
    UpToDate,
    UpdateOffered(async_runtime::JoinHandle<bool>),
}

impl AndroidUpdater {
    async fn status(&self) -> Result<AndroidStatus, UpdateError> {
        Ok(tokio::time::timeout(
            CHECK_TIMEOUT,
            self.installer.run_mobile_plugin_async("status", ()),
        )
        .await??)
    }

    async fn prompt(&self, title: &str, message: String, accept: Option<&str>) -> PromptResult {
        self.installer
            .run_mobile_plugin_async(
                "prompt",
                serde_json::json!({ "title": title, "message": message, "accept": accept }),
            )
            .await
            .unwrap_or_else(|error| {
                eprintln!("Android update prompt failed: {error}");
                PromptResult::default()
            })
    }

    async fn show_error(&self, title: &str, error: UpdateError) {
        eprintln!("{title}: {error}");
        self.prompt(title, "请稍后重试。当前客户端仍可继续使用。".into(), None)
            .await;
    }
}

pub(crate) fn start(app: &AppHandle) {
    let Some(encoded) = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|config| config["pubkey"].as_str())
    else {
        return;
    };
    if let Err(error) = initialize(app, encoded) {
        eprintln!("Android updater initialization failed: {error}");
        return;
    }
    let app = app.clone();
    async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let updater = app.state::<AndroidUpdater>();
        loop {
            let interval = match check_for_update(&app, &updater, true).await {
                Ok(CheckOutcome::Deferred | CheckOutcome::Busy) => DEFERRED_CHECK_INTERVAL,
                Ok(CheckOutcome::UpdateOffered(task)) => match task.await {
                    Ok(true) => CHECK_INTERVAL,
                    Ok(false) => DEFERRED_CHECK_INTERVAL,
                    Err(error) => {
                        eprintln!("Android update task failed: {error}");
                        CHECK_INTERVAL
                    }
                },
                Ok(CheckOutcome::UpToDate) => CHECK_INTERVAL,
                Err(error) => {
                    eprintln!("Android update check failed: {error}");
                    CHECK_INTERVAL
                }
            };
            tokio::time::sleep(interval).await;
        }
    });
}

fn initialize(app: &AppHandle, encoded: &str) -> Result<(), UpdateError> {
    let key = parse_public_key(encoded)?;
    let client = Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(10 * 60))
        .redirect(reqwest::redirect::Policy::none())
        .https_only(true)
        .no_proxy()
        .no_gzip()
        .tls_backend_preconfigured(crate::net::public_tls_config())
        .build()?;
    app.plugin(
        tauri::plugin::Builder::<Wry>::new("android-updater")
            .setup(move |app, api| {
                let installer =
                    api.register_android_plugin("com.ioft.lroclient", "AndroidUpdaterPlugin")?;
                app.manage(AndroidUpdater {
                    last_check: Arc::new(Mutex::new(None)),
                    client,
                    installer,
                    key,
                });
                Ok(())
            })
            .build(),
    )?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn native_check_update(app: AppHandle) -> Result<&'static str, String> {
    let updater = app
        .try_state::<AndroidUpdater>()
        .ok_or("当前客户端未启用应用内更新。")?;
    let outcome = check_for_update(&app, &updater, false)
        .await
        .map_err(|error| {
            eprintln!("Android update check failed: {error}");
            "暂时无法检查客户端更新，请稍后重试。".to_string()
        })?;
    Ok(match outcome {
        CheckOutcome::Deferred | CheckOutcome::Busy => "busy",
        CheckOutcome::UpToDate => "up-to-date",
        CheckOutcome::UpdateOffered(_) => "update-offered",
    })
}

#[tauri::command]
pub(crate) async fn open_webview_update(app: AppHandle, source: String) -> Result<(), String> {
    app.try_state::<AndroidUpdater>()
        .ok_or("Android updater is not registered")?
        .installer
        .run_mobile_plugin_async("openWebViewUpdate", serde_json::json!({ "source": source }))
        .await
        .map_err(|error| error.to_string())
}

async fn check_for_update(
    app: &AppHandle,
    updater: &AndroidUpdater,
    automatic: bool,
) -> Result<CheckOutcome, UpdateError> {
    let Ok(mut last_check) = Arc::clone(&updater.last_check).try_lock_owned() else {
        return Ok(CheckOutcome::Busy);
    };
    if automatic && last_check.is_some_and(|last_check| last_check.elapsed() < CHECK_INTERVAL) {
        return Ok(CheckOutcome::UpToDate);
    }
    let status = updater.status().await?;
    if !status.foreground {
        return Ok(CheckOutcome::Deferred);
    }
    let directory = status.cache_dir.join(UPDATE_DIRECTORY);
    prune_consumed_updates(&directory, status.version_code).await;
    let manifest = tokio::time::timeout(CHECK_TIMEOUT, fetch_manifest(&updater.client)).await??;
    let Some(release) = read_manifest(&manifest, status.version_code, status.sdk)? else {
        *last_check = Some(Instant::now());
        return Ok(CheckOutcome::UpToDate);
    };
    if !updater.status().await?.foreground {
        return Ok(CheckOutcome::Deferred);
    }
    let app = app.clone();
    let task = async_runtime::spawn(async move {
        let presented = apply_if_confirmed(&app, release, &directory).await;
        if presented {
            *last_check = Some(Instant::now());
        }
        presented
    });
    Ok(CheckOutcome::UpdateOffered(task))
}

async fn fetch_manifest(client: &Client) -> Result<Vec<u8>, UpdateError> {
    let mut response = client
        .get(ANDROID_FEED)
        .header(header::CACHE_CONTROL, "no-cache")
        .header(header::ACCEPT_ENCODING, "identity")
        .send()
        .await?;
    if response.status() != StatusCode::OK {
        return Err(format!(
            "Android update manifest returned HTTP {}",
            response.status()
        )
        .into());
    }
    if response
        .content_length()
        .is_some_and(|size| size > MAX_MANIFEST_BYTES as u64)
    {
        return Err("Android update manifest exceeds its size limit".into());
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if bytes.len() + chunk.len() > MAX_MANIFEST_BYTES {
            return Err("Android update manifest exceeds its size limit".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn download_apk(
    updater: &AndroidUpdater,
    release: &AndroidRelease,
    directory: &Path,
) -> Result<TempPath, UpdateError> {
    let mut response = updater
        .client
        .get(&release.url)
        .header(header::ACCEPT_ENCODING, "identity")
        .send()
        .await?;
    if response.status() != StatusCode::OK {
        return Err(format!("Android APK download returned HTTP {}", response.status()).into());
    }
    if response
        .content_length()
        .is_some_and(|size| size != release.size)
    {
        return Err("Android update package length differs from the manifest".into());
    }
    fs::create_dir_all(directory).await?;
    let (file, temporary) = TempFileBuilder::new()
        .prefix(".lro-update-")
        .rand_bytes(16)
        .suffix(".part")
        .tempfile_in(directory)?
        .into_parts();
    let mut file = fs::File::from_std(file);
    let mut bytes = 0u64;
    while let Some(chunk) = response.chunk().await? {
        bytes += chunk.len() as u64;
        if bytes > release.size {
            return Err("Android update package exceeds the announced size".into());
        }
        file.write_all(&chunk).await?;
    }
    file.flush().await?;
    drop(file);
    let release = release.clone();
    let key = updater.key.clone();
    async_runtime::spawn_blocking(move || {
        release.verify_apk(&key, std::fs::File::open(&temporary)?)?;
        Ok(temporary)
    })
    .await?
}

async fn apply_if_confirmed(app: &AppHandle, release: AndroidRelease, directory: &Path) -> bool {
    let updater = app.state::<AndroidUpdater>();
    let notes: String = release.notes.chars().take(1200).collect();
    let offer = updater
        .prompt(
            "发现客户端更新",
            format!(
                "当前版本 {}，新版本 {}。点击下载更新。\n\n{notes}",
                app.package_info().version,
                release.version,
            ),
            Some("下载更新"),
        )
        .await;
    if !offer.confirmed {
        return offer.presented;
    }
    let temporary = match download_apk(&updater, &release, directory).await {
        Ok(package) => package,
        Err(error) => {
            updater.show_error("下载或校验更新失败", error).await;
            return true;
        }
    };
    let ready = updater
        .prompt(
            "更新已准备好",
            format!(
                "{} 已下载并通过签名校验。系统安装器会请你确认，安装时客户端将关闭。",
                release.version,
            ),
            Some("安装更新"),
        )
        .await;
    if !ready.confirmed {
        return true;
    }
    if let Err(error) = open_installer(&updater, temporary, &release, directory).await {
        updater.show_error("打开 Android 安装器失败", error).await;
    }
    true
}

async fn open_installer(
    updater: &AndroidUpdater,
    temporary: TempPath,
    release: &AndroidRelease,
    directory: &Path,
) -> Result<(), UpdateError> {
    let token = temporary
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix(".lro-update-"))
        .and_then(|name| name.strip_suffix(".part"))
        .ok_or("Invalid temporary Android update filename")?;
    let file_name = format!("{}-{token}.apk", release.version_code);
    let path = directory.join(&file_name);
    temporary.persist_noclobber(&path)?;
    let outcome = updater
        .installer
        .run_mobile_plugin_async::<InstallResult>(
            "install",
            InstallPackage {
                file_name: &file_name,
                version: &release.version,
                version_code: release.version_code,
            },
        )
        .await;
    if !matches!(&outcome, Ok(InstallResult { launched: true })) {
        let _ = fs::remove_file(path).await;
    }
    outcome?;
    Ok(())
}

async fn prune_consumed_updates(directory: &Path, installed: u32) {
    let Ok(mut entries) = fs::read_dir(directory).await else {
        return;
    };
    while let Ok(Some(entry)) = entries.next_entry().await {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        let partial = name.starts_with(".lro-update-") && name.ends_with(".part");
        let consumed = name
            .strip_suffix(".apk")
            .and_then(|name| name.split_once('-'))
            .and_then(|(code, _)| code.parse::<u32>().ok())
            .is_some_and(|code| code <= installed);
        if partial || consumed {
            let _ = fs::remove_file(entry.path()).await;
        }
    }
}
