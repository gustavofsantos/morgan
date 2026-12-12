mod support;

use std::sync::atomic::{AtomicI64, Ordering};

use morgan_core::{Core, CoreError, Ctx, TOKEN_TTL};
use morgan_protocol::{Address, Author, Command, ErrorCode, Layout, NoteInit, NotePatch};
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

fn note(core: &mut Core, ctx: &Ctx, board: &str, text: &str) -> String {
    let init = NoteInit {
        text: text.into(),
        ..NoteInit::default()
    };
    core.create_note(ctx, board, init).unwrap().value.id
}

static EDITS: AtomicI64 = AtomicI64::new(0);

/// Writes a new text to `note`, a different one each time.
fn retitle(core: &mut Core, ctx: &Ctx, note: &str) -> Result<String, CoreError> {
    let edit = EDITS.fetch_add(1, Ordering::SeqCst);
    let patch = NotePatch {
        text: Some(format!("Política de trocas {edit}")),
        ..NotePatch::default()
    };
    core.update_note(ctx, note, patch)
        .map(|written| written.value.id)
}

fn locked(result: Result<impl std::fmt::Debug, CoreError>, by: &str) {
    match result {
        Err(error @ CoreError::Locked(_)) => {
            assert_eq!(error.body().code, ErrorCode::Locked);
            assert!(error.to_string().contains(by), "{error}");
        }
        other => panic!("expected a lock held by {by:?}, got {other:?}"),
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

    let token = core.acquire_token(&claude(), &loja, &[]).unwrap();
    assert_eq!(token.board, Address::board(&loja));
    assert!(token.notes.is_empty());
    let claude = claude().with_token(Some(token.token.clone()));
    let note = core
        .create_note(&claude, &loja, NoteInit::default())
        .unwrap();
    assert_eq!(note.change.work.as_deref(), Some(token.work.as_str()));
    refused(write(&mut core, &claude, &own.value.id), "outro quadro");

    let again = core.acquire_token(&support::claude(), &loja, &[]).unwrap();
    assert_eq!(again.token, token.token);
    assert_eq!(again.notes, vec![Address::note(&note.value.id)]);
    let person = write(&mut core, &me(), &loja).unwrap();
    assert!(!person.is_empty());
}

#[test]
fn agents_share_a_board_and_each_holds_its_own_notes() {
    let (mut core, _) = core();
    let loja = board(&mut core, "Loja");
    let policy = note(&mut core, &me(), &loja, "Política de devoluções");
    let claude = holding(&mut core, &claude(), &loja);
    let gemini = holding(&mut core, &gemini(), &loja);
    let theirs = note(&mut core, &gemini, &loja, "Frete grátis");
    retitle(&mut core, &claude, &policy).unwrap();

    locked(retitle(&mut core, &gemini, &policy), "Claude Code");
    locked(retitle(&mut core, &claude, &theirs), "Gemini");
    locked(core.create_line(&claude, &loja, &policy, &theirs), "Gemini");
    locked(
        core.archive(&gemini, &Address::note(&policy)),
        "Claude Code",
    );
    retitle(&mut core, &me(), &policy).unwrap();
    let stolen = gemini.with_token(claude.token.clone());
    refused(retitle(&mut core, &stolen, &theirs), "inválido");

    core.release_token(&claude, claude.token.as_deref().unwrap());
    retitle(&mut core, &gemini, &policy).unwrap();
    let line = core.create_line(&gemini, &loja, &policy, &theirs).unwrap();
    let claude = holding(&mut core, &support::claude(), &loja);
    locked(core.archive(&claude, &line.value.address), "Gemini");
}

#[test]
fn asking_for_notes_holds_all_of_them_or_none() {
    let (mut core, _) = core();
    let loja = board(&mut core, "Loja");
    let outro = board(&mut core, "Outro");
    let policy = note(&mut core, &me(), &loja, "Política de devoluções");
    let shipping = note(&mut core, &me(), &loja, "Frete grátis");
    let elsewhere = note(&mut core, &me(), &outro, "Newsletter");
    let token = core
        .acquire_token(&claude(), &loja, std::slice::from_ref(&policy))
        .unwrap();
    assert_eq!(token.notes, vec![Address::note(&policy)]);

    let both = [shipping.clone(), policy.clone()];
    locked(core.acquire_token(&gemini(), &loja, &both), "Claude Code");
    let gemini = holding(&mut core, &gemini(), &loja);
    let claude = claude().with_token(Some(token.token));
    retitle(&mut core, &claude, &shipping).unwrap();
    locked(retitle(&mut core, &gemini, &shipping), "Claude Code");

    let wrong = core.acquire_token(&support::gemini(), &loja, &[elsewhere]);
    assert!(matches!(wrong, Err(CoreError::Invalid(why)) if why.contains("não está no quadro")));
    let missing = core.acquire_token(&support::gemini(), &loja, &["nope".into()]);
    assert!(matches!(missing, Err(CoreError::NotFound(_))));
    assert!(matches!(
        core.acquire_token(&support::claude(), "nope", &[]),
        Err(CoreError::NotFound(_))
    ));
}

#[test]
fn the_board_itself_changes_only_while_one_agent_holds_a_token_on_it() {
    let (mut core, _) = core();
    let loja = board(&mut core, "Loja");
    let claude = holding(&mut core, &claude(), &loja);
    let gemini = holding(&mut core, &gemini(), &loja);
    locked(core.rename_board(&claude, &loja, "Loja nova"), "Gemini");
    locked(core.archive(&gemini, &Address::board(&loja)), "Claude Code");
    core.rename_board(&me(), &loja, "Loja da pessoa").unwrap();

    core.release_connection("conn-2");
    core.rename_board(&claude, &loja, "Loja nova").unwrap();
}

#[test]
fn an_agent_cannot_revert_a_note_another_agent_holds() {
    let (mut core, _) = core();
    let loja = board(&mut core, "Loja");
    let policy = note(&mut core, &me(), &loja, "Política de devoluções");
    let claude = holding(&mut core, &claude(), &loja);
    let change = core
        .update_note(
            &claude,
            &policy,
            NotePatch {
                text: Some("Política de trocas".into()),
                ..NotePatch::default()
            },
        )
        .unwrap()
        .change;
    core.release_token(&claude, claude.token.as_deref().unwrap());
    core.acquire_token(&gemini(), &loja, std::slice::from_ref(&policy))
        .unwrap();
    let claude = holding(&mut core, &support::claude(), &loja);
    locked(core.undo(&claude, &change.id), "Gemini");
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
    let held = write(&mut core, &claude, &loja).unwrap();
    NOW.store(2 * TOKEN_TTL - 1, Ordering::SeqCst);
    write(&mut core, &claude, &loja).unwrap();
    NOW.store(3 * TOKEN_TTL, Ordering::SeqCst);
    core.expire_tokens();
    assert!(core.works(&me()).is_empty());
    refused(write(&mut core, &claude, &loja), "vencido");
    let gemini = holding(&mut core, &gemini(), &loja);
    retitle(&mut core, &gemini, &held).unwrap();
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
