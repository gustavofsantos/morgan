//! What the stop sequence and the foreground check need from the OS: signals, the processes of a
//! session, and a process's name. Linux reads `/proc`; macOS asks `libproc` and `getsid`.

pub(crate) use libc::{SIGHUP, SIGKILL};

/// Sends `signal` to one process. A process that is already gone is not an error; pids under 2
/// (every process, or init) are never signalled.
pub(crate) fn signal(pid: i32, signal: libc::c_int) {
    if pid > 1 {
        // SAFETY: kill has no memory effects.
        unsafe { libc::kill(pid, signal) };
    }
}

/// Sends `signal` to a process group.
pub(crate) fn signal_group(pgid: i32, signal: libc::c_int) {
    if pgid > 1 {
        // SAFETY: killpg has no memory effects.
        unsafe { libc::killpg(pgid, signal) };
    }
}

/// The session id of `pid` (0 for this process); `None` when it cannot be read.
pub(crate) fn session_of(pid: i32) -> Option<i32> {
    // SAFETY: getsid has no memory effects.
    let session = unsafe { libc::getsid(pid) };
    (session >= 0).then_some(session)
}

/// The session `pid` leads, when it leads one. `None` for the app's own session, so a sweep can
/// never reach the app.
pub(crate) fn led_session(pid: i32) -> Option<i32> {
    let session = session_of(pid)?;
    let own = session_of(0)?;
    (session == pid && session != own && session > 1).then_some(session)
}

/// One line of `/proc/<pid>/stat`: the process state and its session id. The name in parentheses
/// may hold spaces and parentheses, so the fields are read after the last `)`.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn parse_stat(stat: &str) -> Option<(char, i32)> {
    let rest = &stat[stat.rfind(')')? + 1..];
    let mut fields = rest.split_whitespace();
    let state = fields.next()?.chars().next()?;
    // state, ppid, pgrp, session
    let session = fields.nth(2)?.parse().ok()?;
    Some((state, session))
}

/// Every live (not zombie) process whose session is `session`.
#[cfg(target_os = "linux")]
pub(crate) fn session_members(session: i32) -> Vec<i32> {
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return Vec::new();
    };
    entries
        .filter_map(|entry| entry.ok()?.file_name().to_str()?.parse::<i32>().ok())
        .filter(|pid| {
            std::fs::read_to_string(format!("/proc/{pid}/stat"))
                .ok()
                .and_then(|stat| parse_stat(&stat))
                .is_some_and(|(state, sid)| sid == session && state != 'Z')
        })
        .collect()
}

/// Every process whose session is `session`.
#[cfg(target_os = "macos")]
pub(crate) fn session_members(session: i32) -> Vec<i32> {
    let size = std::mem::size_of::<libc::pid_t>();
    // SAFETY: a null buffer asks libproc for the number of pids.
    let count = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
    let Ok(count) = usize::try_from(count) else {
        return Vec::new();
    };
    let mut pids: Vec<libc::pid_t> = vec![0; count + 64];
    let bytes = libc::c_int::try_from(pids.len() * size).unwrap_or(libc::c_int::MAX);
    // SAFETY: the buffer holds `bytes` bytes of pids.
    let listed = unsafe { libc::proc_listallpids(pids.as_mut_ptr().cast(), bytes) };
    pids.truncate(usize::try_from(listed).unwrap_or(0));
    pids.into_iter()
        .filter(|pid| *pid > 0)
        .filter(|pid| session_of(*pid) == Some(session))
        .collect()
}

/// No session sweep elsewhere: the stop sequence signals the shell and its foreground group only.
#[cfg(not(any(target_os = "linux", target_os = "macos")))]
pub(crate) fn session_members(_session: i32) -> Vec<i32> {
    Vec::new()
}

/// A process's short name (`vim`, `claude`), for the terminal's title and quit prompts.
#[cfg(target_os = "linux")]
pub(crate) fn name(pid: i32) -> Option<String> {
    let comm = std::fs::read_to_string(format!("/proc/{pid}/comm")).ok()?;
    Some(comm.trim_end().to_owned()).filter(|name| !name.is_empty())
}

#[cfg(target_os = "macos")]
pub(crate) fn name(pid: i32) -> Option<String> {
    let mut buffer = [0u8; 256];
    // SAFETY: the buffer holds 256 bytes; libproc writes at most that many.
    let len = unsafe { libc::proc_name(pid, buffer.as_mut_ptr().cast(), 256) };
    let len = usize::try_from(len).ok().filter(|len| *len > 0)?;
    Some(String::from_utf8_lossy(&buffer[..len]).into_owned())
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
pub(crate) fn name(_pid: i32) -> Option<String> {
    None
}
