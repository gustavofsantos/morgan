mod support;

use morgan_core::{CoreError, Ctx, Refusal};
use morgan_protocol::{
    Arrow, DiagramOp, DiagramPatch, EdgeKind, EdgePatch, Item, Layout, MemberInit, NotationChange,
    NoteColor, NoteInit, NotePatch,
};
use serde_json::Value;
use support::{claude, core, holding, me};

struct Setup {
    core: morgan_core::Core,
    board: String,
    diagram: String,
    /// The node types of the architecture template, by name.
    pessoa: String,
    servico: String,
    banco: String,
    /// The connection types of the architecture template, by name.
    usa: String,
    chama: String,
}

fn setup() -> Setup {
    let (mut core, _events) = core();
    let board = core
        .create_board(&me(), "Fluxo de devoluções e trocas", Layout::Whiteboard)
        .unwrap()
        .value
        .id;
    let diagram = architecture(&mut core, &board, "Arquitetura de devoluções");
    let frame = diagram_value(&mut core, &diagram);
    let types = |name: &str| {
        frame["notation"]["nodeTypes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|node| node["name"] == name)
            .map(|node| node["id"].as_str().unwrap().to_owned())
            .unwrap()
    };
    let edges = |name: &str| {
        frame["notation"]["edgeTypes"]
            .as_array()
            .unwrap()
            .iter()
            .find(|edge| edge["name"] == name)
            .map(|edge| edge["id"].as_str().unwrap().to_owned())
            .unwrap()
    };
    Setup {
        pessoa: types("person"),
        servico: types("service"),
        banco: types("database"),
        usa: edges("uses"),
        chama: edges("calls"),
        core,
        board,
        diagram,
    }
}

fn architecture(core: &mut morgan_core::Core, board: &str, title: &str) -> String {
    core.create_diagram(
        &me(),
        morgan_core::NewDiagram {
            board: board.into(),
            title: title.into(),
            purpose: "Como um pedido de devolução vira reembolso".into(),
            template: "arquitetura".into(),
            x: 320.0,
            y: 110.0,
        },
    )
    .unwrap()
    .value
    .id
}

/// The diagram as the core stores it, as JSON.
fn diagram_value(core: &mut morgan_core::Core, diagram: &str) -> Value {
    let read = core
        .read(&me(), &morgan_protocol::Address::diagram(diagram))
        .unwrap();
    match read {
        Item::Diagram(diagram) => serde_json::to_value(diagram).unwrap(),
        other => panic!("not a diagram: {other:?}"),
    }
}

fn member(s: &mut Setup, node_type: &str, text: &str, x: f64, y: f64) -> String {
    s.core
        .create_member(
            &me(),
            &s.diagram,
            MemberInit {
                node_type: node_type.into(),
                text: text.into(),
                x: Some(x),
                y: Some(y),
                ..Default::default()
            },
        )
        .unwrap()
        .value
        .id
}

fn loose(s: &mut Setup, text: &str, x: f64, y: f64) -> String {
    s.core
        .create_note(
            &me(),
            &s.board,
            NoteInit {
                text: text.into(),
                x,
                y,
                ..Default::default()
            },
        )
        .unwrap()
        .value
        .id
}

fn revision(s: &mut Setup) -> i64 {
    diagram_value(&mut s.core, &s.diagram)["revision"]
        .as_i64()
        .unwrap()
}

fn note(s: &mut Setup, id: &str) -> Value {
    match s
        .core
        .read(&me(), &morgan_protocol::Address::note(id))
        .unwrap()
    {
        Item::Note(note) => serde_json::to_value(note).unwrap(),
        other => panic!("not a note: {other:?}"),
    }
}

fn line(s: &mut Setup, id: &str) -> Value {
    match s
        .core
        .read(&me(), &morgan_protocol::Address::line(id))
        .unwrap()
    {
        Item::Line(line) => serde_json::to_value(line).unwrap(),
        other => panic!("not a line: {other:?}"),
    }
}

fn refusal(error: CoreError) -> Refusal {
    match error {
        CoreError::Refused(refusal) => refusal,
        other => panic!("expected a refusal, got {other:?}"),
    }
}

fn agent_read(s: &mut Setup) -> Value {
    s.core.diagram_read(&claude(), &s.diagram).unwrap()
}

#[test]
fn t1_read_gives_topology_with_short_ids_and_no_coordinates() {
    let mut s = setup();
    let (pessoa, servico, banco_tipo) = (s.pessoa.clone(), s.servico.clone(), s.banco.clone());
    let cliente = member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    let app = member(&mut s, &servico, "API de devoluções", 300.0, 40.0);
    let banco = member(&mut s, &banco_tipo, "Banco de pedidos", 300.0, 200.0);
    let usa = s
        .core
        .create_edge(
            &me(),
            morgan_core::EdgeInit {
                diagram: s.diagram.clone(),
                from: cliente.clone(),
                to: app.clone(),
                edge_type: s.usa.clone(),
                arrow: None,
                label: None,
            },
        )
        .unwrap()
        .value;
    s.core
        .create_edge(
            &me(),
            morgan_core::EdgeInit {
                diagram: s.diagram.clone(),
                from: app.clone(),
                to: banco.clone(),
                edge_type: s.chama.clone(),
                arrow: Some(Arrow::Both),
                label: Some("pede o estorno".into()),
            },
        )
        .unwrap();
    let read = agent_read(&mut s);
    assert_eq!(read["formato"], 1);
    assert_eq!(read["revisao"].as_i64().unwrap(), revision(&mut s));
    assert_eq!(read["titulo"], "Arquitetura de devoluções");
    let members = read["membros"].as_array().unwrap();
    assert_eq!(members.len(), 3);
    assert_eq!(members[0]["id"], "n1");
    assert_eq!(members[0]["tipoNome"], "person");
    assert_eq!(members[0]["texto"], "Cliente");
    let edges = read["conexoes"].as_array().unwrap();
    assert_eq!(edges.len(), 2);
    assert_eq!(edges[0]["origem"], "n1");
    assert_eq!(edges[0]["destino"], "n2");
    assert_eq!(edges[0]["tipoNome"], "uses");
    assert_eq!(edges[1]["seta"], "dois_lados");
    assert_eq!(edges[1]["rotulo"], "pede o estorno");
    assert!(
        !read.to_string().contains("\"x\""),
        "no coordinates in the read"
    );
    let _ = usa;
}

#[test]
fn t2_stale_batch_is_refused_and_nothing_changes() {
    let mut s = setup();
    let pessoa_type = s.pessoa.clone();
    member(&mut s, &pessoa_type, "Cliente", 40.0, 40.0);
    let read_at = revision(&mut s);
    let pessoa = s.pessoa.clone();
    let before = agent_read(&mut s);
    // The person edits the diagram after the agent read it.
    s.core
        .update_diagram(
            &me(),
            &s.diagram.clone(),
            DiagramPatch {
                purpose: Some("Outro propósito".into()),
                ..Default::default()
            },
        )
        .unwrap();
    let error = s
        .core
        .diagram_apply(
            &claude(),
            &s.diagram.clone(),
            read_at,
            vec![DiagramOp::MemberAdd {
                node_type: pessoa,
                text: "Gerente".into(),
                color: None,
                near: None,
                reference: None,
            }],
        )
        .unwrap_err();
    let refusal = refusal(error);
    assert_eq!(refusal.code, "REVISAO_DESATUALIZADA");
    assert!(refusal.detail["alteradosDesde"].as_array().is_some());
    let after = agent_read(&mut s);
    assert_eq!(after["membros"], before["membros"], "nothing was added");
}

#[test]
fn t3_dragging_out_keeps_membership_and_only_leave_removes_it() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let cliente = member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    // Drag far to the right: the frame grows, the member stays a member.
    s.core
        .update_note(
            &me(),
            &cliente,
            NotePatch {
                x: Some(900.0),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(note(&mut s, &cliente)["diagram"], s.diagram.as_str());
    s.core
        .update_note(
            &me(),
            &cliente,
            NotePatch {
                x: Some(900.0),
                ..Default::default()
            },
        )
        .unwrap();
    s.core.leave_diagram(&me(), &cliente).unwrap();
    assert!(note(&mut s, &cliente)["diagram"].is_null());
}

#[test]
fn t4_undo_restores_a_member_that_left_and_its_typed_connections() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let servico = s.servico.clone();
    let cliente = member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    let app = member(&mut s, &servico, "App", 300.0, 40.0);
    let edge = s
        .core
        .create_edge(
            &me(),
            morgan_core::EdgeInit {
                diagram: s.diagram.clone(),
                from: cliente.clone(),
                to: app.clone(),
                edge_type: s.usa.clone(),
                arrow: None,
                label: None,
            },
        )
        .unwrap()
        .value;
    let left = s.core.leave_diagram(&me(), &cliente).unwrap().change;
    assert_eq!(line(&mut s, &edge.id)["edge"], "common");
    assert!(note(&mut s, &cliente)["diagram"].is_null());
    s.core.undo(&me(), &left.id).unwrap();
    assert_eq!(note(&mut s, &cliente)["diagram"], s.diagram.as_str());
    assert_eq!(note(&mut s, &cliente)["nodeType"], pessoa.as_str());
    let restored = line(&mut s, &edge.id);
    assert_eq!(restored["edge"], "typed");
    assert_eq!(restored["edgeType"], s.usa.as_str());
}

#[test]
fn t5_archiving_the_diagram_gives_back_loose_notes_and_common_lines() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let servico = s.servico.clone();
    let cliente = member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    let app = member(&mut s, &servico, "App", 300.0, 40.0);
    let edge = s
        .core
        .create_edge(
            &me(),
            morgan_core::EdgeInit {
                diagram: s.diagram.clone(),
                from: cliente.clone(),
                to: app.clone(),
                edge_type: s.usa.clone(),
                arrow: None,
                label: None,
            },
        )
        .unwrap()
        .value;
    let archive = s
        .core
        .archive(&me(), &morgan_protocol::Address::diagram(&s.diagram))
        .unwrap()
        .change;
    assert!(note(&mut s, &cliente)["diagram"].is_null());
    assert!(note(&mut s, &app)["diagram"].is_null());
    assert_eq!(line(&mut s, &edge.id)["edge"], "common");
    assert!(line(&mut s, &edge.id)["diagram"].is_null());
    assert_eq!(
        note(&mut s, &cliente)["text"],
        "Cliente",
        "nothing is deleted"
    );
    s.core.undo(&me(), &archive.id).unwrap();
    assert_eq!(note(&mut s, &cliente)["diagram"], s.diagram.as_str());
}

#[test]
fn t6_a_type_in_use_is_not_removed_and_the_error_counts_its_members() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    member(&mut s, &pessoa, "Gerente", 40.0, 200.0);
    let error = s
        .core
        .edit_notation(
            &me(),
            &s.diagram.clone(),
            NotationChange::RemoveNodeType {
                node_type: pessoa.clone(),
            },
        )
        .unwrap_err();
    let message = error.to_string();
    assert!(message.contains("2 members"), "{message}");
    let frame = diagram_value(&mut s.core, &s.diagram);
    assert_eq!(frame["notation"]["nodeTypes"].as_array().unwrap().len(), 5);
}

#[test]
fn t7_a_plain_line_between_a_member_and_a_loose_note_is_an_annotation_not_typed() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let cliente = member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    let duvida = loose(
        &mut s,
        "Dúvida: reembolso parcial entra no fluxo?",
        500.0,
        400.0,
    );
    let plain = s
        .core
        .create_line(&me(), &s.board.clone(), &duvida, &cliente)
        .unwrap()
        .value;
    assert_eq!(plain.edge, EdgeKind::Annotation);
    assert!(plain.edge_type.is_none());
    let read = agent_read(&mut s);
    assert!(read["conexoes"].as_array().unwrap().is_empty());
    let annotations = read["anotacoes"].as_array().unwrap();
    assert_eq!(annotations.len(), 1);
    assert_eq!(annotations[0]["foraDoDiagrama"], true);
    assert_eq!(annotations[0]["membro"], "n1");
}

#[test]
fn t8_an_agent_cannot_create_a_type() {
    let mut s = setup();
    let error = s
        .core
        .edit_notation(
            &claude(),
            &s.diagram.clone(),
            NotationChange::AddNodeType {
                name: "queue".into(),
                color: None,
                description: "Mensagens".into(),
            },
        )
        .unwrap_err();
    assert!(matches!(error, CoreError::Invalid(_)), "{error:?}");
    let current = revision(&mut s);
    let diagram = s.diagram.clone();
    let refusal = s
        .core
        .diagram_apply(
            &claude(),
            &diagram,
            current,
            vec![DiagramOp::MemberAdd {
                node_type: "tipo-novo".into(),
                text: "Pedidos".into(),
                color: None,
                near: None,
                reference: None,
            }],
        )
        .unwrap_err();
    let refusal = refusal_of(refusal);
    assert_eq!(refusal.code, "TIPO_INEXISTENTE");
    assert_eq!(refusal.detail["validos"].as_array().unwrap().len(), 5);
    let frame = diagram_value(&mut s.core, &s.diagram);
    assert_eq!(frame["notation"]["nodeTypes"].as_array().unwrap().len(), 5);
}

fn refusal_of(error: CoreError) -> Refusal {
    refusal(error)
}

#[test]
fn t9_renaming_a_type_keeps_ids_and_only_that_diagram_changes() {
    let mut s = setup();
    let other = architecture(&mut s.core, &s.board.clone(), "Outro diagrama");
    let pessoa = s.pessoa.clone();
    member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    s.core
        .edit_notation(
            &me(),
            &s.diagram.clone(),
            NotationChange::UpdateNodeType {
                node_type: pessoa.clone(),
                name: Some("cliente".into()),
                color: None,
                description: None,
            },
        )
        .unwrap();
    let read = agent_read(&mut s);
    assert_eq!(read["membros"][0]["tipoNome"], "cliente");
    let frame = diagram_value(&mut s.core, &s.diagram);
    assert_eq!(frame["notation"]["nodeTypes"][0]["id"], pessoa.as_str());
    let untouched = diagram_value(&mut s.core, &other);
    assert_eq!(untouched["notation"]["nodeTypes"][0]["name"], "person");
}

#[test]
fn t10_the_same_type_between_the_same_pair_is_refused_in_both_directions() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let servico = s.servico.clone();
    let a = member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    let b = member(&mut s, &servico, "App", 300.0, 40.0);
    let edge = |from: &str, to: &str, usa: &str| morgan_core::EdgeInit {
        diagram: String::new(),
        from: from.into(),
        to: to.into(),
        edge_type: usa.into(),
        arrow: None,
        label: None,
    };
    let mut first = edge(&a, &b, &s.usa.clone());
    first.diagram = s.diagram.clone();
    s.core.create_edge(&me(), first).unwrap();
    let mut reverse = edge(&b, &a, &s.usa.clone());
    reverse.diagram = s.diagram.clone();
    assert!(s.core.create_edge(&me(), reverse).is_err());
    let mut other_type = edge(&b, &a, &s.chama.clone());
    other_type.diagram = s.diagram.clone();
    s.core
        .create_edge(&me(), other_type)
        .expect("another type is allowed");
}

#[test]
fn t11_and_t12_the_eighth_type_repeats_the_colour_and_keeps_its_name() {
    let mut s = setup();
    for name in ["a", "b", "c", "d", "e"] {
        s.core
            .edit_notation(
                &me(),
                &s.diagram.clone(),
                NotationChange::AddNodeType {
                    name: name.into(),
                    color: None,
                    description: String::new(),
                },
            )
            .unwrap();
    }
    let frame = diagram_value(&mut s.core, &s.diagram);
    let types = frame["notation"]["nodeTypes"].as_array().unwrap();
    assert_eq!(types.len(), 10);
    assert_eq!(types[0]["color"], "yellow");
    assert_eq!(
        types[7]["color"], types[0]["color"],
        "the eighth repeats the first colour"
    );
    assert_eq!(
        types[7]["name"], "c",
        "the eighth type is the third added one"
    );
    let eleventh = s.core.edit_notation(
        &me(),
        &s.diagram.clone(),
        NotationChange::AddNodeType {
            name: "f".into(),
            color: None,
            description: String::new(),
        },
    );
    assert!(eleventh.is_err(), "an eleventh type is refused");
}

#[test]
fn t13_the_61st_member_is_refused_with_a_message() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    for at in 0..60 {
        member(&mut s, &pessoa, &format!("Membro {at}"), 0.0, 0.0);
    }
    let error = s
        .core
        .create_member(
            &me(),
            &s.diagram.clone(),
            MemberInit {
                node_type: pessoa,
                text: "O 61º".into(),
                ..Default::default()
            },
        )
        .unwrap_err();
    assert!(error.to_string().contains("60 members"), "{error}");
}

#[test]
fn t15_a_batch_is_one_change_and_undo_takes_all_of_it_back() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let servico = s.servico.clone();
    let cliente = member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    let read_at = revision(&mut s);
    let agent = claude();
    let applied = s
        .core
        .diagram_apply(
            &agent,
            &s.diagram.clone(),
            read_at,
            vec![
                DiagramOp::MemberAdd {
                    node_type: servico.clone(),
                    text: "API de devoluções".into(),
                    color: None,
                    near: Some("n1".into()),
                    reference: Some("api".into()),
                },
                DiagramOp::EdgeAdd {
                    from: "n1".into(),
                    to: "api".into(),
                    edge_type: "uses".into(),
                    arrow: None,
                    label: None,
                    reference: None,
                },
            ],
        )
        .unwrap();
    assert_eq!(
        applied.value.created.len(),
        2,
        "the member and the connection"
    );
    let change = applied.change.clone();
    let members = agent_read(&mut s)["membros"].as_array().unwrap().len();
    assert_eq!(members, 2);
    assert!(
        s.core
            .conflicts(&me(), std::slice::from_ref(&change.id))
            .unwrap()
            .is_empty()
    );
    s.core.undo(&me(), &change.id).unwrap();
    assert_eq!(agent_read(&mut s)["membros"].as_array().unwrap().len(), 1);
    assert!(
        agent_read(&mut s)["conexoes"]
            .as_array()
            .unwrap()
            .is_empty()
    );
    assert!(note(&mut s, &cliente)["diagram"] == s.diagram.as_str());
}

#[test]
fn t15_an_item_edited_after_the_batch_asks_for_confirmation() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let read_at = revision(&mut s);
    let agent = claude();
    let applied = s
        .core
        .diagram_apply(
            &agent,
            &s.diagram.clone(),
            read_at,
            vec![DiagramOp::MemberAdd {
                node_type: pessoa,
                text: "Gerente".into(),
                color: None,
                near: None,
                reference: None,
            }],
        )
        .unwrap();
    let id = applied.value.created[0].id.clone();
    let stable = applied.value.created[0].address.clone();
    let _ = id;
    let member_id = stable.trim_start_matches("morgan://note/").to_owned();
    s.core
        .update_note(
            &me(),
            &member_id,
            NotePatch {
                text: Some("Gerente comercial".into()),
                ..Default::default()
            },
        )
        .unwrap();
    let conflicts = s
        .core
        .conflicts(&me(), std::slice::from_ref(&applied.change.id))
        .unwrap();
    assert_eq!(conflicts, vec![stable]);
}

#[test]
fn revision_grows_with_each_change_and_bookkeeping_survives_undo() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let before = revision(&mut s);
    let cliente = member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    assert_eq!(revision(&mut s), before + 1);
    let change = s.core.leave_diagram(&me(), &cliente).unwrap().change;
    assert_eq!(revision(&mut s), before + 2);
    s.core.undo(&me(), &change.id).unwrap();
    assert_eq!(
        revision(&mut s),
        before + 3,
        "undo writes a new revision, never an older one"
    );
}

#[test]
fn a_frame_grows_to_keep_the_margin_and_never_shrinks() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let cliente = member(&mut s, &pessoa, "Cliente", 700.0, 300.0);
    let frame = diagram_value(&mut s.core, &s.diagram);
    assert!(
        frame["w"].as_f64().unwrap() >= 700.0 + 180.0 + 40.0,
        "grows to the right"
    );
    let width = frame["w"].as_f64().unwrap();
    s.core
        .update_note(
            &me(),
            &cliente,
            NotePatch {
                x: Some(20.0),
                ..Default::default()
            },
        )
        .unwrap();
    let frame = diagram_value(&mut s.core, &s.diagram);
    assert!(
        frame["w"].as_f64().unwrap() >= width,
        "the frame never shrinks"
    );
    assert_eq!(
        note(&mut s, &cliente)["x"],
        40.0,
        "a member at the edge keeps the margin"
    );
}

#[test]
fn a_new_member_goes_to_a_free_place_beside_the_linked_one() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let cliente = member(&mut s, &pessoa, "Cliente", 100.0, 100.0);
    let second = s
        .core
        .create_member(
            &me(),
            &s.diagram.clone(),
            MemberInit {
                node_type: pessoa,
                text: "Vizinho".into(),
                near: Some(cliente.clone()),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    assert_eq!(
        second.x - 100.0,
        220.0,
        "220 px to the right of the linked member"
    );
    assert_eq!(second.y, 100.0);
}

#[test]
fn an_agent_batch_refuses_an_edge_it_cannot_make() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let a = member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    let loose_note = loose(&mut s, "Nota solta", 500.0, 400.0);
    let read_at = revision(&mut s);
    let error = s
        .core
        .diagram_apply(
            &claude(),
            &s.diagram.clone(),
            read_at,
            vec![DiagramOp::EdgeAdd {
                from: "n1".into(),
                to: loose_note.clone(),
                edge_type: "uses".into(),
                arrow: None,
                label: None,
                reference: None,
            }],
        )
        .unwrap_err();
    assert!(error.to_string().contains("in this diagram"), "{error}");
    assert_eq!(note(&mut s, &a)["text"], "Cliente");
}

#[test]
fn a_label_longer_than_forty_characters_is_refused_and_a_patch_can_clear_it() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let servico = s.servico.clone();
    let a = member(&mut s, &pessoa, "Cliente", 40.0, 40.0);
    let b = member(&mut s, &servico, "App", 300.0, 40.0);
    let edge = s
        .core
        .create_edge(
            &me(),
            morgan_core::EdgeInit {
                diagram: s.diagram.clone(),
                from: a,
                to: b,
                edge_type: s.usa.clone(),
                arrow: Some(Arrow::Neither),
                label: Some("x".repeat(40)),
            },
        )
        .unwrap()
        .value;
    let long = s.core.update_edge(
        &me(),
        &edge.id,
        EdgePatch {
            label: Some(Some("y".repeat(41))),
            ..Default::default()
        },
    );
    assert!(long.is_err());
    let cleared = s
        .core
        .update_edge(
            &me(),
            &edge.id,
            EdgePatch {
                label: Some(None),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    assert!(cleared.label.is_none());
    assert_eq!(cleared.arrow, Some(Arrow::Neither));
}

#[test]
fn a_member_can_have_its_own_colour_and_clear_it() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    let cliente = s
        .core
        .create_member(
            &me(),
            &s.diagram.clone(),
            MemberInit {
                node_type: pessoa,
                text: "Cliente".into(),
                own_color: Some(NoteColor::Pink),
                x: Some(40.0),
                y: Some(40.0),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    assert_eq!(cliente.own_color, Some(NoteColor::Pink));
    let cleared = s
        .core
        .update_note(
            &me(),
            &cliente.id,
            NotePatch {
                own_color: Some(None),
                ..Default::default()
            },
        )
        .unwrap()
        .value;
    assert_eq!(cleared.own_color, None);
}

#[test]
fn an_edge_patch_is_the_only_way_to_change_a_typed_connection_and_loose_lines_are_not_typed() {
    let mut s = setup();
    let a = loose(&mut s, "Uma", 0.0, 0.0);
    let b = loose(&mut s, "Outra", 300.0, 0.0);
    let plain = s
        .core
        .create_line(&me(), &s.board.clone(), &a, &b)
        .unwrap()
        .value;
    assert_eq!(plain.edge, EdgeKind::Common);
    let error = s
        .core
        .update_edge(&me(), &plain.id, EdgePatch::default())
        .unwrap_err();
    assert!(error.to_string().contains("type"), "{error}");
}

#[test]
fn the_agent_read_of_a_diagram_has_the_format_and_the_revision() {
    let mut s = setup();
    let read = agent_read(&mut s);
    assert_eq!(read["formato"], morgan_core::DIAGRAM_FORMAT);
    assert_eq!(read["notacao"]["origem"], "arquitetura");
    let _ = holding;
    let _ = Ctx::person();
}

#[test]
fn an_agent_batch_grows_the_frame_around_the_members_it_places() {
    let mut s = setup();
    let pessoa = s.pessoa.clone();
    member(&mut s, &pessoa, "Cliente", 700.0, 300.0);
    let read_at = revision(&mut s);
    let diagram = s.diagram.clone();
    s.core
        .diagram_apply(
            &claude(),
            &diagram,
            read_at,
            vec![DiagramOp::MemberAdd {
                node_type: pessoa,
                text: "Vizinho".into(),
                color: None,
                near: Some("n1".into()),
                reference: None,
            }],
        )
        .unwrap();
    let frame = diagram_value(&mut s.core, &s.diagram);
    // The neighbour sits 220 px right of the first member: 920 + 180 + 40 of margin.
    assert!(frame["w"].as_f64().unwrap() >= 1140.0, "{frame}");
}
