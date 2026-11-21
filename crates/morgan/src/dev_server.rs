//! Loopback-only HTTP transport for the dev Vite server.

use std::{
    env,
    io::{Write, stdout},
    net::Ipv4Addr,
    path::PathBuf,
    sync::Arc,
};

use anyhow::{Context, bail};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Request, State},
    http::{HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::post,
};
use morgan_core::{DATA_DIR_ENV, Store, dev_fixture::Fixture};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::app::*;

const TOKEN_ENV: &str = "MORGAN_BROWSER_TOKEN";
const COMMANDS_PREFIX: &str = "/__morgan_dev/commands/{name}";
const RESET_PATH: &str = "/__morgan_dev/reset";

struct Bridge {
    app: AppState,
    host: HeaderValue,
    authorization: HeaderValue,
}

pub(crate) fn run() -> anyhow::Result<()> {
    let options = Options::parse(env::args().skip(2))?;
    let token = env::var(TOKEN_ENV).context("start the browser bridge with pnpm app:browser")?;
    if token.len() < 32 {
        bail!("browser bridge token is too short");
    }
    let authorization = HeaderValue::from_str(&format!("Bearer {token}"))?;
    let temporary = options
        .data_dir
        .is_none()
        .then(tempfile::tempdir)
        .transpose()?;
    let data_dir = options
        .data_dir
        .or_else(|| temporary.as_ref().map(|dir| dir.path().to_owned()))
        .expect("a data directory is configured");
    std::fs::create_dir_all(&data_dir)?;
    let _telemetry = crate::telemetry::init_browser(&data_dir);
    // The bridge never reads or writes the developer's real ~/.config/morgan.
    let settings_env = morgan_core::settings::Env {
        config: Some(data_dir.join("config.toml").into()),
        ..morgan_core::settings::Env::from_process()
    };
    let app = AppState::new(Store::open(&data_dir.join("morgan.sqlite3"))?, settings_env);
    if let Some(fixture) = options
        .fixture
        .or_else(|| temporary.is_some().then_some(Fixture::Small))
    {
        app.reset_fixture(fixture).map_err(anyhow::Error::msg)?;
    }

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()?;
    runtime.block_on(async move {
        let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, options.port)).await?;
        let addr = listener.local_addr()?;
        let state = Arc::new(Bridge {
            app,
            host: HeaderValue::from_str(&addr.to_string())?,
            authorization,
        });
        let router = Router::new()
            .route(COMMANDS_PREFIX, post(command))
            .route(RESET_PATH, post(reset))
            .layer(DefaultBodyLimit::max(16 * 1024 * 1024))
            .route_layer(middleware::from_fn_with_state(state.clone(), authorize))
            .with_state(state);
        // The launcher reads the private endpoint before starting Vite.
        println!("MORGAN_BRIDGE_URL=http://{addr}");
        stdout().flush()?;
        axum::serve(listener, router).await?;
        Ok(())
    })
}

async fn authorize(State(state): State<Arc<Bridge>>, request: Request, next: Next) -> Response {
    let headers = request.headers();
    if headers.get(header::HOST) != Some(&state.host)
        || headers.get(header::AUTHORIZATION) != Some(&state.authorization)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    next.run(request).await
}

type BridgeResult = Result<Json<Value>, BridgeError>;

struct BridgeError(StatusCode, String);

impl IntoResponse for BridgeError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "message": self.1 }))).into_response()
    }
}

impl BridgeError {
    fn internal(error: impl ToString) -> Self {
        Self(StatusCode::INTERNAL_SERVER_ERROR, error.to_string())
    }
}

async fn command(
    State(state): State<Arc<Bridge>>,
    Path(name): Path<String>,
    Json(args): Json<Value>,
) -> BridgeResult {
    tokio::task::spawn_blocking(move || dispatch(&state.app, &name, args))
        .await
        .map_err(BridgeError::internal)?
        .map(Json)
}

macro_rules! dispatch_commands {
    ($($(#[$attr:meta])* $name:ident($($arg:ident: $ty:ty),*) -> $result:ty),* $(,)?) => {
        fn dispatch(app: &AppState, name: &str, args: Value) -> Result<Value, BridgeError> {
            match name {
                $(
                    $(#[$attr])*
                    stringify!($name) => {
                        #[derive(Deserialize)]
                        #[serde(rename_all = "camelCase")]
                        struct Args { $($arg: $ty),* }
                        let Args { $($arg),* } = serde_json::from_value(args)
                            .map_err(|error| BridgeError(StatusCode::BAD_REQUEST, error.to_string()))?;
                        let result: $result = app.$name($($arg),*).map_err(BridgeError::internal)?;
                        serde_json::to_value(result).map_err(BridgeError::internal)
                    }
                )*
                _ => Err(BridgeError(StatusCode::NOT_FOUND, "unknown core command".to_owned())),
            }
        }

        #[cfg(test)]
        const COMMAND_NAMES: &[&str] = &[$($(#[$attr])* stringify!($name)),*];
    };
}
app_commands!(dispatch_commands);

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum FixtureName {
    Empty,
    Small,
    Stress,
}

impl FixtureName {
    fn fixture(self) -> Fixture {
        match self {
            Self::Empty => Fixture::Empty,
            Self::Small => Fixture::Small,
            Self::Stress => Fixture::default_stress(),
        }
    }
}

#[derive(Deserialize)]
struct Reset {
    fixture: FixtureName,
}

async fn reset(
    State(state): State<Arc<Bridge>>,
    Json(Reset { fixture }): Json<Reset>,
) -> BridgeResult {
    let board_id = tokio::task::spawn_blocking(move || state.app.reset_fixture(fixture.fixture()))
        .await
        .map_err(BridgeError::internal)?
        .map_err(BridgeError::internal)?;
    Ok(Json(json!({ "boardId": board_id })))
}

struct Options {
    data_dir: Option<PathBuf>,
    fixture: Option<Fixture>,
    port: u16,
}

impl Options {
    fn parse(mut args: impl Iterator<Item = String>) -> anyhow::Result<Self> {
        let mut options = Self {
            data_dir: env::var_os(DATA_DIR_ENV)
                .filter(|path| !path.is_empty())
                .map(PathBuf::from),
            fixture: None,
            port: 0,
        };
        while let Some(flag) = args.next() {
            let value = args
                .next()
                .with_context(|| format!("{flag} needs a value"))?;
            match flag.as_str() {
                "--data-dir" => options.data_dir = Some(PathBuf::from(value)),
                "--port" => options.port = value.parse().context("invalid bridge port")?,
                "--fixture" => {
                    let name: FixtureName = serde_json::from_value(Value::String(value))
                        .context("fixture must be empty, small, or stress")?;
                    options.fixture = Some(name.fixture());
                }
                _ => bail!("unknown browser bridge flag {flag}"),
            }
        }
        Ok(options)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_commands_all_come_from_the_table_and_dispatch_on_the_bridge() {
        let native_source = include_str!("app.rs");
        // The only Tauri command and registration must be the generated ones.
        assert_eq!(native_source.matches("#[tauri::command]").count(), 1);
        assert_eq!(native_source.matches("tauri::generate_handler!").count(), 1);
        assert!(native_source.contains("app_commands!(register_commands)"));

        let dir = tempfile::tempdir().unwrap();
        let settings_env = morgan_core::settings::Env {
            config: Some(dir.path().join("config.toml").into()),
            ..morgan_core::settings::Env::from_process()
        };
        let app = AppState::new(
            Store::open(&dir.path().join("morgan.sqlite3")).unwrap(),
            settings_env,
        );
        for name in COMMAND_NAMES {
            if let Err(error) = dispatch(&app, name, json!({})) {
                assert_ne!(
                    error.0,
                    StatusCode::NOT_FOUND,
                    "{name} is missing on the bridge"
                );
            }
        }
        assert!(matches!(
            dispatch(&app, "missing", json!({})),
            Err(BridgeError(StatusCode::NOT_FOUND, _))
        ));
    }
}
