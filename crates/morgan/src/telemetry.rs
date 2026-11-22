//! Dev-only telemetry: structured events and closed spans as JSON Lines in a local file.
//!
//! Everything here exists only with the `dev-telemetry` cargo feature. Without it `init` is a
//! no-op and no subscriber, file sink or UI forwarding is compiled in. Nothing is sent over the
//! network. Logs never go to stdout (`morgan mcp` owns it); stderr is opt-in via `MORGAN_LOG_STDERR`.

#[derive(Clone, Copy)]
pub enum Process {
    App,
    Mcp,
}

/// Keeps the background writer alive; drop it at process exit to flush.
pub struct Guard {
    #[cfg(feature = "dev-telemetry")]
    _writer: tracing_appender::non_blocking::WorkerGuard,
}

#[cfg(not(feature = "dev-telemetry"))]
pub fn init(_process: Process) -> Guard {
    Guard {}
}

#[cfg(feature = "dev-telemetry")]
pub use dev::init;

#[cfg(all(debug_assertions, feature = "dev-browser"))]
pub use dev::init_browser;

#[cfg(feature = "dev-telemetry")]
mod dev {
    use std::{io::Write, path::PathBuf, time::Instant};

    use serde_json::{Map, Value, json};
    use tracing::{
        Event, Subscriber,
        field::{Field, Visit},
        span,
    };
    use tracing_appender::{non_blocking::NonBlocking, rolling};
    use tracing_subscriber::{
        EnvFilter, Layer,
        layer::{Context, SubscriberExt},
        registry::LookupSpan,
        util::SubscriberInitExt,
    };

    use super::{Guard, Process};

    /// Overrides the telemetry folder (default: `telemetry/` in the app data dir).
    const DIR_ENV: &str = "MORGAN_TELEMETRY_DIR";
    /// Replaces the default filter, `EnvFilter` syntax, e.g. `MORGAN_LOG=info,morgan_core=debug`.
    const FILTER_ENV: &str = "MORGAN_LOG";
    /// Our spans and events at `info`; dependencies (rmcp, tauri) only when they warn.
    const DEFAULT_FILTER: &str = "warn,morgan=info,morgan_core=info,ui=info";
    const STDERR_ENV: &str = "MORGAN_LOG_STDERR";
    const FILE_PREFIX: &str = "morgan";
    const FILE_SUFFIX: &str = "jsonl";
    /// One file per day; the oldest are deleted past this many.
    const MAX_FILES: usize = 7;

    pub fn telemetry_dir() -> Option<PathBuf> {
        match std::env::var_os(DIR_ENV) {
            Some(dir) => Some(PathBuf::from(dir)),
            None => morgan_core::data_dir()
                .ok()
                .map(|dir| dir.join("telemetry")),
        }
    }

    pub fn init(process: Process) -> Guard {
        init_at(process, telemetry_dir().expect("no telemetry directory"))
    }

    #[cfg(all(debug_assertions, feature = "dev-browser"))]
    pub fn init_browser(data_dir: &std::path::Path) -> Guard {
        let dir = std::env::var_os(DIR_ENV)
            .map(PathBuf::from)
            .unwrap_or_else(|| data_dir.join("telemetry"));
        init_at(Process::App, dir)
    }

    fn init_at(process: Process, dir: PathBuf) -> Guard {
        // Created up front: the appender prunes old files before it creates the folder and complains.
        std::fs::create_dir_all(&dir).expect("cannot create telemetry directory");
        let appender = rolling::Builder::new()
            .rotation(rolling::Rotation::DAILY)
            .filename_prefix(FILE_PREFIX)
            .filename_suffix(FILE_SUFFIX)
            .max_log_files(MAX_FILES)
            .build(&dir)
            .expect("cannot open telemetry file");
        let (writer, guard) = tracing_appender::non_blocking(appender);
        let filter =
            EnvFilter::try_from_env(FILTER_ENV).unwrap_or_else(|_| EnvFilter::new(DEFAULT_FILTER));
        let layer = JsonLines {
            writer,
            process: match process {
                Process::App => "app",
                Process::Mcp => "mcp",
            },
            pid: std::process::id(),
            session: uuid::Uuid::now_v7().to_string(),
        };
        let stderr = std::env::var_os(STDERR_ENV).map(|_| {
            tracing_subscriber::fmt::layer()
                .with_writer(std::io::stderr)
                .with_target(true)
        });
        // Ignore a second init (tests): the first subscriber stays.
        let _ = tracing_subscriber::registry()
            .with(stderr)
            .with(layer.with_filter(filter))
            .try_init();
        Guard { _writer: guard }
    }

    struct JsonLines {
        writer: NonBlocking,
        process: &'static str,
        pid: u32,
        session: String,
    }

    struct SpanData {
        start: Instant,
        fields: Map<String, Value>,
    }

    #[derive(Default)]
    struct Fields(Map<String, Value>);

    impl Visit for Fields {
        fn record_str(&mut self, field: &Field, value: &str) {
            self.0.insert(field.name().to_owned(), json!(value));
        }
        fn record_i64(&mut self, field: &Field, value: i64) {
            self.0.insert(field.name().to_owned(), json!(value));
        }
        fn record_u64(&mut self, field: &Field, value: u64) {
            self.0.insert(field.name().to_owned(), json!(value));
        }
        fn record_f64(&mut self, field: &Field, value: f64) {
            self.0.insert(field.name().to_owned(), json!(value));
        }
        fn record_bool(&mut self, field: &Field, value: bool) {
            self.0.insert(field.name().to_owned(), json!(value));
        }
        fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
            self.0
                .insert(field.name().to_owned(), json!(format!("{value:?}")));
        }
    }

    impl JsonLines {
        #[expect(
            clippy::too_many_arguments,
            reason = "legacy: over the complexity limit; shrink it, never grow it"
        )]
        fn write(
            &self,
            mut fields: Map<String, Value>,
            level: &str,
            target: &str,
            name: &str,
            kind: &str,
        ) {
            // Reserved keys are written last so event fields cannot overwrite them.
            fields.insert("ts".into(), json!(timestamp()));
            fields.insert("level".into(), json!(level));
            fields.insert("process".into(), json!(self.process));
            fields.insert("pid".into(), json!(self.pid));
            fields.insert("session".into(), json!(self.session));
            fields.insert("target".into(), json!(target));
            fields.insert("name".into(), json!(name));
            fields.insert("kind".into(), json!(kind));
            let mut line = Value::Object(fields).to_string();
            line.push('\n');
            // A failed telemetry write must never affect the app.
            let _ = self.writer.clone().write_all(line.as_bytes());
        }
    }

    /// UTC, RFC 3339 with milliseconds.
    fn timestamp() -> String {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default();
        let secs = now.as_secs() as i64;
        let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
        // Civil-from-days (Howard Hinnant).
        let z = days + 719_468;
        let era = z.div_euclid(146_097);
        let doe = z.rem_euclid(146_097);
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let day = doy - (153 * mp + 2) / 5 + 1;
        let month = if mp < 10 { mp + 3 } else { mp - 9 };
        let year = yoe + era * 400 + i64::from(month <= 2);
        format!(
            "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
            rem / 3600,
            rem % 3600 / 60,
            rem % 60,
            now.subsec_millis()
        )
    }

    impl<S: Subscriber + for<'a> LookupSpan<'a>> Layer<S> for JsonLines {
        fn on_new_span(&self, attrs: &span::Attributes<'_>, id: &span::Id, ctx: Context<'_, S>) {
            let mut fields = Fields::default();
            attrs.record(&mut fields);
            if let Some(span) = ctx.span(id) {
                span.extensions_mut().insert(SpanData {
                    start: Instant::now(),
                    fields: fields.0,
                });
            }
        }

        fn on_record(&self, id: &span::Id, values: &span::Record<'_>, ctx: Context<'_, S>) {
            let Some(span) = ctx.span(id) else { return };
            let mut fields = Fields::default();
            values.record(&mut fields);
            if let Some(data) = span.extensions_mut().get_mut::<SpanData>() {
                data.fields.extend(fields.0);
            }
        }

        fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
            let mut fields = Fields::default();
            event.record(&mut fields);
            let meta = event.metadata();
            let name = match fields.0.remove("message") {
                Some(Value::String(message)) => message,
                _ => meta.name().to_owned(),
            };
            self.write(
                fields.0,
                meta.level().as_str(),
                meta.target(),
                &name,
                "event",
            );
        }

        fn on_close(&self, id: span::Id, ctx: Context<'_, S>) {
            let Some(span) = ctx.span(&id) else { return };
            let Some(data) = span.extensions_mut().remove::<SpanData>() else {
                return;
            };
            let mut fields = data.fields;
            fields.insert(
                "duration_ms".into(),
                json!(data.start.elapsed().as_secs_f64() * 1000.0),
            );
            let meta = span.metadata();
            self.write(
                fields,
                meta.level().as_str(),
                meta.target(),
                meta.name(),
                "span",
            );
        }
    }
}
