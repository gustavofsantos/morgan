mod support;

use std::sync::atomic::{AtomicI64, Ordering};

use morgan_core::{Core, CoreError, Ctx, TOKEN_TTL};
use morgan_protocol::{Address, Author, Command, ErrorCode, Layout, NoteInit};
use support::{claude, core, gemini, holding, me};

fn board(core: &mut Core, title: &str) -> String {
    core.create_board(&me(), title, Layout::Whiteboard)
        .unwrap()
        .value
        .id
}

fn write(core: &mut Core, ctx: &Ctx, board: &str) -> Result<String, CoreError> {
    core.create_note(ctx, board, NoteInit::default())
        .map(|written| written.value.id)
}

fn refused(result: Result<String, CoreError>, says: &str) {
    match result {
        Err(CoreError::Invalid(why)) => assert!(why.contains(says), "{why}"),
        other => panic!("expected a refusal saying {says:?}, got {other:?}"),
    }
}

#[test]
fn an_agent_writes_to_a_board_only_with_its_token() {
    let (mut core, _) = core();
    let loja = board(&mut core, "Loja");
    refused(write(&mut core, &claude(), &loja), "token_acquire");
    let own = core
        .create_board(&claude(), "Do agente", Layout::Whiteboard)
        .unwrap();
    assert_eq!(own.change.work, None);

    let token = core.acquire_token(&claude(), &loja).unwrap();
    assert_eq!(token.board, Address::board(&loja));
    let claude = claude().with_token(Some(token.token.clone()));
    let note = core
        .create_note(&claude, &loja, NoteInit::default())
        .unwrap();
    assert_eq!(note.change.work.as_deref(), Some(token.work.as_str()));
    refused(write(&mut core, &claude, &own.value.id), "outro quadro");

    let again = core.acquire_token(&support::claude(), &loja).unwrap();
    assert_eq!(again.token, token.token);
    let person = write(&mut core, &me(), &loja).unwrap();
    assert!(!person.is_empty());
}

#[test]
fn a_board_with_an_active_token_is_closed_to_other_agents() {
    let (mut core, _) = core();
    let loja = board(&mut core, "Loja");
    let claude = holding(&mut core, &claude(), &loja);
    let locked = core.acquire_token(&gemini(), &loja).unwrap_err();
    assert!(matches!(&locked, CoreError::Locked(why) if why.contains("Claude Code")));
    assert_eq!(locked.body().code, ErrorCode::Locked);

    let stolen = gemini().with_token(claude.token.clone());
    refused(write(&mut core, &stolen, &loja), "inválido");

    core.release_token(&claude, claude.token.as_deref().unwrap());
    refused(write(&mut core, &claude, &loja), "inválido");
    let gemini = holding(&mut core, &gemini(), &loja);
    write(&mut core, &gemini, &loja).unwrap();

    core.release_connection("conn-2");
    holding(&mut core, &support::claude(), &loja);
    assert!(matches!(
        core.acquire_token(&support::claude(), "nope"),
        Err(CoreError::NotFound(_))
    ));
}

static NOW: AtomicI64 = AtomicI64::new(0);

fn clock() -> i64 {
    NOW.load(Ordering::SeqCst)
}

#[test]
fn a_token_ends_after_its_time_without_use() {
    let mut core = core().0.with_clock(clock);
    NOW.store(1, Ordering::SeqCst);
    let loja = board(&mut core, "Loja");
    let claude = holding(&mut core, &claude(), &loja);
    NOW.store(TOKEN_TTL, Ordering::SeqCst);
    write(&mut core, &claude, &loja).unwrap();
    NOW.store(2 * TOKEN_TTL - 1, Ordering::SeqCst);
    write(&mut core, &claude, &loja).unwrap();
    NOW.store(3 * TOKEN_TTL, Ordering::SeqCst);
    core.expire_tokens();
    assert!(core.works(&me()).is_empty());
    refused(write(&mut core, &claude, &loja), "vencido");
    holding(&mut core, &gemini(), &loja);
}

#[test]
fn a_work_starts_with_its_token_and_ends_when_given_back() {
    let (mut core, events) = core();
    let loja = board(&mut core, "Loja");
    let claude = holding(&mut core, &claude(), &loja);
    let outro = board(&mut core, "Outro");
    holding(&mut core, &gemini(), &outro);
    let started = events.works();
    assert_eq!(started.len(), 2);
    assert_eq!(started[0].board, loja);
    assert_eq!(
        started[0].author,
        Author::Agent {
            name: "Claude Code".into()
        }
    );
    assert_eq!(started[0].ended_at, None);
    let listed = core.execute(&me(), Command::ListWorks).unwrap();
    assert_eq!(listed.as_array().unwrap().len(), 2);
    assert_eq!(listed[0]["id"], started[0].id.as_str());

    write(&mut core, &claude, &loja).unwrap();
    assert!(events.works().is_empty());
    core.release_token(&claude, claude.token.as_deref().unwrap());
    core.release_connection("conn-2");
    let ended = events.works();
    assert_eq!(ended.len(), 2);
    assert!(ended.iter().all(|work| work.ended_at.is_some()));
    assert!(core.works(&me()).is_empty());
}
