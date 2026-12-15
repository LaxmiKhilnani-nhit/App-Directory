//! Serves the portable Windows client and its installer script for staff to download
//! from the server.
//!
//! The exe and the `.bat` are mounted at runtime from the `release/` and `scripts/`
//! directories (see docker-compose.yml), so publishing a new client needs no API-image
//! rebuild and the build still works on a Linux server that has no Windows binary.

use std::path::{Path, PathBuf};

use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

use crate::state::AppState;

const DEFAULT_PATH: &str = "/app/client/App Directory.exe";
const DEFAULT_INSTALLER_PATH: &str = "/app/scripts/install-app-directory.bat";

fn exe_path(state: &AppState) -> PathBuf {
    std::env::var("CLIENT_EXE")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .or_else(|| state.config.client_exe.clone())
        .unwrap_or_else(|| PathBuf::from(DEFAULT_PATH))
}

fn installer_path() -> PathBuf {
    std::env::var("INSTALLER_BAT")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(DEFAULT_INSTALLER_PATH))
}

pub async fn get(State(state): State<AppState>) -> Response {
    serve_file(
        &exe_path(&state),
        "App Directory.exe",
        "client_not_available",
        "The Windows client has not been placed in the server's release folder yet.",
    )
}

/// The installer `.bat`, served so it can be shared as a link (email clients block
/// `.bat` attachments). It downloads the client itself when the exe is not bundled.
pub async fn installer() -> Response {
    serve_file(
        &installer_path(),
        "install-app-directory.bat",
        "installer_not_available",
        "The installer script has not been placed on the server yet.",
    )
}

fn serve_file(path: &Path, filename: &str, code: &'static str, message: &str) -> Response {
    let bytes = match std::fs::read(path) {
        Ok(bytes) if !bytes.is_empty() => bytes,
        _ => {
            return (
                StatusCode::NOT_FOUND,
                Json(json!({ "error": { "code": code, "message": message } })),
            )
                .into_response();
        }
    };

    let mut response = Response::new(Body::from(bytes));
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/octet-stream"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    if let Ok(value) = HeaderValue::from_str(&format!("attachment; filename=\"{filename}\"")) {
        headers.insert(header::CONTENT_DISPOSITION, value);
    }
    response
}
