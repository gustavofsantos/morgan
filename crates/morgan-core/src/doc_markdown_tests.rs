use crate::blocks::{Attr, BlockType};
use crate::board::{Content, NodeKind};
use crate::doc_markdown::doc_markdown;

fn doc(title: &str) -> Content {
    Content::create(NodeKind::Doc, title).unwrap()
}

/// Appends a block at the end and returns its id.
fn push(content: &mut Content, block_type: BlockType, text: &str) -> String {
    let last = content.blocks().last().map(|block| block.id.clone());
    content
        .insert_block(last.as_deref(), block_type, text)
        .unwrap()
}

fn attr(content: &mut Content, id: &str, key: &str, value: Attr) {
    content.set_attr(id, key, value).unwrap();
}

fn mark(content: &mut Content, id: &str, range: (usize, usize), name: &str, value: Attr) {
    content
        .set_block_mark(id, range.0, range.1, name, Some(value))
        .unwrap();
}

#[test]
fn the_title_is_the_one_top_heading_and_headings_sit_below_it() {
    let mut content = doc("Launch checklist");
    let h = push(&mut content, BlockType::Heading, "Before the sale");
    attr(&mut content, &h, "level", Attr::Int(1));
    let h2 = push(&mut content, BlockType::Heading, "Pricing");
    attr(&mut content, &h2, "level", Attr::Int(2));
    push(
        &mut content,
        BlockType::Paragraph,
        "Confirm prices with Priya.",
    );
    assert_eq!(
        doc_markdown(&content).unwrap(),
        "# Launch checklist\n\n## Before the sale\n\n### Pricing\n\nConfirm prices with Priya.\n"
    );
}

#[test]
fn an_untitled_empty_doc_is_an_empty_line_and_empty_paragraphs_are_skipped() {
    let mut content = doc("");
    push(&mut content, BlockType::Paragraph, "");
    assert_eq!(doc_markdown(&content).unwrap(), "\n");
}

#[test]
fn marks_nest_and_links_keep_their_target() {
    let mut content = doc("Glossary");
    let p = push(
        &mut content,
        BlockType::Paragraph,
        "SKU means stock keeping unit",
    );
    mark(&mut content, &p, (0, 3), "bold", Attr::Bool(true));
    mark(&mut content, &p, (0, 9), "italic", Attr::Bool(true));
    mark(
        &mut content,
        &p,
        (10, 28),
        "link",
        Attr::Str("https://lumen.example/sku".into()),
    );
    let q = push(&mut content, BlockType::Paragraph, "Run make stock now");
    mark(&mut content, &q, (4, 14), "code", Attr::Bool(true));
    mark(&mut content, &q, (15, 18), "strike", Attr::Bool(true));
    let markdown = doc_markdown(&content).unwrap();
    assert!(
        markdown.contains("***SKU** means* [stock keeping unit](https://lumen.example/sku)"),
        "{markdown}"
    );
    assert!(markdown.contains("Run `make stock` ~~now~~"), "{markdown}");
}

#[test]
fn lists_number_per_level_and_nest_by_indent() {
    let mut content = doc("Returns policy");
    for (text, list, indent) in [
        ("Check the receipt", "ordered", 0),
        ("Within 30 days", "bullet", 1),
        ("Inspect the item", "ordered", 0),
        ("Refund issued", "check", 0),
    ] {
        let id = push(&mut content, BlockType::ListItem, text);
        attr(&mut content, &id, "list", Attr::Str(list.into()));
        if indent > 0 {
            attr(&mut content, &id, "indent", Attr::Int(indent));
        }
        if list == "check" {
            attr(&mut content, &id, "checked", Attr::Bool(true));
        }
    }
    push(
        &mut content,
        BlockType::Paragraph,
        "Tomás answers questions.",
    );
    let unchecked = push(&mut content, BlockType::ListItem, "Email the customer");
    attr(&mut content, &unchecked, "list", Attr::Str("check".into()));
    assert_eq!(
        doc_markdown(&content).unwrap(),
        "# Returns policy\n\n1. Check the receipt\n    - Within 30 days\n2. Inspect the item\n- [x] Refund issued\n\nTomás answers questions.\n\n- [ ] Email the customer\n"
    );
}

#[test]
fn code_quote_callout_question_decision_and_agent_note() {
    let mut content = doc("Checkout steps");
    let code = push(&mut content, BlockType::Code, "cart.total()\n``` inside");
    attr(&mut content, &code, "language", Attr::Str("js".into()));
    push(&mut content, BlockType::Quote, "Fast checkout\nwins");
    push(&mut content, BlockType::Callout, "Test on mobile");
    push(&mut content, BlockType::Question, "Guest checkout?");
    let decision = push(&mut content, BlockType::Decision, "Ship one-page checkout");
    attr(
        &mut content,
        &decision,
        "status",
        Attr::Str("accepted".into()),
    );
    push(&mut content, BlockType::Decision, "Drop PayPal");
    let note = push(
        &mut content,
        BlockType::AgentNote,
        "Steps 2 and 3 repeat the address",
    );
    attr(
        &mut content,
        &note,
        "author",
        Attr::Str("Jun's agent".into()),
    );
    push(&mut content, BlockType::AgentNote, "No author");
    let markdown = doc_markdown(&content).unwrap();
    for expected in [
        "````js\ncart.total()\n``` inside\n````",
        "> Fast checkout\\\n> wins",
        "> [!NOTE]\n> Test on mobile",
        "**Question:** Guest checkout?",
        "**Decision (accepted):** Ship one-page checkout",
        "**Decision (proposed):** Drop PayPal",
        "> **Agent note from Jun's agent:** Steps 2 and 3 repeat the address",
        "> **Agent note:** No author",
    ] {
        assert!(
            markdown.contains(expected),
            "missing {expected:?} in\n{markdown}"
        );
    }
}

#[test]
fn a_table_gets_a_column_header_and_escaped_cells() {
    let mut content = doc("Product descriptions");
    let table = push(&mut content, BlockType::Table, "");
    let sku = content.add_table_column(&table).unwrap();
    let copy = content.add_table_column(&table).unwrap();
    let row = content.insert_table_row(&table, None).unwrap();
    content
        .replace_table_cell(&table, &row, &sku, 0, 0, "LMP-01")
        .unwrap();
    content
        .replace_table_cell(&table, &row, &copy, 0, 0, "Warm | dimmable\nlamp")
        .unwrap();
    push(&mut content, BlockType::Table, "");
    let markdown = doc_markdown(&content).unwrap();
    assert!(
        markdown.ends_with(
            "| Column 1 | Column 2 |\n| --- | --- |\n| LMP-01 | Warm \\| dimmable<br>lamp |\n"
        ),
        "{markdown}"
    );
}

#[test]
fn text_that_looks_like_markdown_is_escaped() {
    let mut content = doc("# Peak season retro");
    push(&mut content, BlockType::Paragraph, "# not a heading");
    push(
        &mut content,
        BlockType::Paragraph,
        "1. not a list, *not* bold [x]",
    );
    push(&mut content, BlockType::Paragraph, "- not an item");
    let markdown = doc_markdown(&content).unwrap();
    assert!(
        markdown.starts_with("# \\# Peak season retro\n"),
        "{markdown}"
    );
    assert!(markdown.contains("\n\\# not a heading\n"), "{markdown}");
    assert!(
        markdown.contains("\n1\\. not a list, \\*not\\* bold \\[x\\]\n"),
        "{markdown}"
    );
    assert!(markdown.contains("\n\\- not an item\n"), "{markdown}");
}
