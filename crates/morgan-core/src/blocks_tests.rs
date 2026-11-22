use automerge::{ObjType, ROOT, ReadDoc, transaction::Transactable};

use crate::blocks::{Attr, BlockType};
use crate::board::{Content, NodeKind};

fn doc() -> Content {
    Content::create(NodeKind::Doc, "Title").unwrap()
}

fn texts(content: &Content) -> Vec<String> {
    content.blocks().into_iter().map(|b| b.text).collect()
}

fn ids(content: &Content) -> Vec<String> {
    content.blocks().into_iter().map(|b| b.id).collect()
}

/// A second replica of the same doc, as another peer would hold it.
fn fork(content: &mut Content) -> Content {
    let id = content.id().to_owned();
    let bytes = content.tracked_mut().save_full();
    Content::from_snapshot(&id, &bytes).unwrap()
}

fn merge(into: &mut Content, from: &mut Content) {
    into.tracked_mut().merge_from(from.tracked_mut()).unwrap();
}

#[test]
fn a_new_doc_has_no_blocks_and_an_empty_tag_list() {
    let content = doc();
    assert!(content.blocks().is_empty());
    assert!(content.tag_ids().is_empty());
    assert_eq!(content.archived_at(), None);
}

#[test]
fn blocks_are_inserted_after_a_given_block_and_read_in_order() {
    let mut content = doc();
    let first = content
        .insert_block(None, BlockType::Paragraph, "one")
        .unwrap();
    let third = content
        .insert_block(Some(&first), BlockType::Paragraph, "three")
        .unwrap();
    let second = content
        .insert_block(Some(&first), BlockType::Heading, "two")
        .unwrap();
    assert_eq!(ids(&content), vec![first.clone(), second, third]);
    assert_eq!(texts(&content), vec!["one", "two", "three"]);
    let quote = content
        .insert_block(Some(&first), BlockType::Quote, "q")
        .unwrap();
    assert_eq!(content.blocks()[1].block_type, BlockType::Quote);
    let after_quote = content
        .insert_block(Some(&quote), BlockType::ListItem, "li")
        .unwrap();
    assert_eq!(ids(&content)[2], after_quote);
    let at_start = content.insert_block(None, BlockType::Code, "zero").unwrap();
    assert_eq!(ids(&content)[0], at_start);
}

#[test]
fn inserting_after_a_missing_or_archived_block_is_an_error() {
    let mut content = doc();
    assert!(
        content
            .insert_block(Some("nope"), BlockType::Paragraph, "x")
            .is_err()
    );
    let id = content
        .insert_block(None, BlockType::Paragraph, "x")
        .unwrap();
    content.archive_block(&id).unwrap();
    assert!(
        content
            .insert_block(Some(&id), BlockType::Paragraph, "y")
            .is_err()
    );
}

#[test]
fn text_is_edited_by_character_range_including_multibyte_text() {
    let mut content = doc();
    let id = content
        .insert_block(None, BlockType::Paragraph, "crème brûlée")
        .unwrap();
    content.replace_text(&id, 6, 12, "fraîche").unwrap();
    assert_eq!(texts(&content), vec!["crème fraîche"]);
    content.replace_text(&id, 2, 3, "e").unwrap();
    assert_eq!(texts(&content), vec!["creme fraîche"]);
    assert!(content.replace_text(&id, 5, 99, "").is_err());
}

#[test]
fn attrs_are_set_and_read_back() {
    let mut content = doc();
    let id = content.insert_block(None, BlockType::Heading, "h").unwrap();
    content.set_attr(&id, "level", Attr::Int(2)).unwrap();
    content
        .set_attr(&id, "id", Attr::Str("intro".into()))
        .unwrap();
    content.set_attr(&id, "done", Attr::Bool(true)).unwrap();
    let block = &content.blocks()[0];
    assert_eq!(block.attrs["level"], Attr::Int(2));
    assert_eq!(block.attrs["id"], Attr::Str("intro".into()));
    assert_eq!(block.attrs["done"], Attr::Bool(true));
}

#[test]
fn moving_a_block_changes_only_its_order_and_keeps_its_id_and_text() {
    let mut content = doc();
    let a = content
        .insert_block(None, BlockType::Paragraph, "a")
        .unwrap();
    let b = content
        .insert_block(Some(&a), BlockType::Paragraph, "b")
        .unwrap();
    let c = content
        .insert_block(Some(&b), BlockType::Paragraph, "c")
        .unwrap();
    content.move_block(&a, Some(&c)).unwrap();
    assert_eq!(ids(&content), vec![b.clone(), c.clone(), a.clone()]);
    content.move_block(&a, None).unwrap();
    assert_eq!(ids(&content), vec![a.clone(), b, c]);
    assert!(content.move_block(&a, Some(&a)).is_err());
    assert_eq!(texts(&content), vec!["a", "b", "c"]);
}

#[test]
fn an_archived_block_is_hidden_but_not_deleted() {
    let mut content = doc();
    let a = content
        .insert_block(None, BlockType::Paragraph, "a")
        .unwrap();
    let b = content
        .insert_block(Some(&a), BlockType::Paragraph, "b")
        .unwrap();
    content.archive_block(&a).unwrap();
    assert_eq!(ids(&content), vec![b]);
}

#[test]
fn concurrent_move_and_edit_of_the_same_block_keep_both() {
    let mut left = doc();
    let a = left
        .insert_block(None, BlockType::Paragraph, "aprons")
        .unwrap();
    let b = left
        .insert_block(Some(&a), BlockType::Paragraph, "bowls")
        .unwrap();
    let c = left
        .insert_block(Some(&b), BlockType::Paragraph, "candles")
        .unwrap();
    let mut right = fork(&mut left);

    left.move_block(&b, Some(&c)).unwrap();
    right.replace_text(&b, 2, 2, "X").unwrap();

    let mut left_merged = fork(&mut left);
    merge(&mut left_merged, &mut right);
    merge(&mut right, &mut left);

    for peer in [&left_merged, &right] {
        assert_eq!(ids(peer), vec![a.clone(), c.clone(), b.clone()]);
        assert_eq!(texts(peer), vec!["aprons", "candles", "boXwls"]);
    }
}

#[test]
fn concurrent_inserts_after_the_same_block_both_survive_in_the_same_order() {
    let mut left = doc();
    let a = left.insert_block(None, BlockType::Paragraph, "a").unwrap();
    let mut right = fork(&mut left);
    left.insert_block(Some(&a), BlockType::Paragraph, "L")
        .unwrap();
    right
        .insert_block(Some(&a), BlockType::Paragraph, "R")
        .unwrap();
    let mut left_merged = fork(&mut left);
    merge(&mut left_merged, &mut right);
    merge(&mut right, &mut left);
    assert_eq!(ids(&left_merged), ids(&right));
    assert_eq!(left_merged.blocks().len(), 3);
}

#[test]
fn malformed_blocks_are_skipped_and_unknown_blocks_read_as_paragraphs() {
    let mut content = doc();
    let good = content
        .insert_block(None, BlockType::Paragraph, "ok")
        .unwrap();
    let doc = content.tracked_mut().doc_mut();
    let blocks = doc.get(ROOT, "blocks").unwrap().unwrap().1;

    let future = doc.put_object(&blocks, "future", ObjType::Map).unwrap();
    doc.put(&future, "order", "a5").unwrap();
    doc.put(&future, "type", "diagram").unwrap();
    let no_order = doc.put_object(&blocks, "no-order", ObjType::Map).unwrap();
    doc.put(&no_order, "type", "paragraph").unwrap();
    let bad_order = doc.put_object(&blocks, "bad-order", ObjType::Map).unwrap();
    doc.put(&bad_order, "order", "a0!").unwrap();
    doc.put(&bad_order, "type", "paragraph").unwrap();
    doc.put(&blocks, "scalar", 7).unwrap();

    assert_eq!(ids(&content), vec![good, "future".to_owned()]);
    assert_eq!(content.blocks()[1].block_type, BlockType::Paragraph);
}

#[test]
fn a_table_block_reads_rows_and_cells_in_row_order_skipping_archived_rows() {
    let mut content = doc();
    let id = content.insert_block(None, BlockType::Table, "").unwrap();
    let doc = content.tracked_mut().doc_mut();
    let blocks = doc.get(ROOT, "blocks").unwrap().unwrap().1;
    let block = doc.get(&blocks, id.as_str()).unwrap().unwrap().1;
    let rows = doc.get(&block, "rows").unwrap().unwrap().1;
    for (row_id, order, archived) in [("r2", "a1", false), ("r1", "a0", false), ("r3", "a2", true)]
    {
        let row = doc.put_object(&rows, row_id, ObjType::Map).unwrap();
        doc.put(&row, "order", order).unwrap();
        if archived {
            doc.put(&row, "archived_at", 1).unwrap();
        }
        let cells = doc.put_object(&row, "cells", ObjType::Map).unwrap();
        let cell = doc.put_object(&cells, "c0", ObjType::Text).unwrap();
        doc.splice_text(&cell, 0, 0, row_id).unwrap();
    }
    let table = &content.blocks()[0];
    let rows: Vec<_> = table
        .rows
        .iter()
        .map(|r| (r.id.as_str(), r.cells[0].1.as_str()))
        .collect();
    assert_eq!(rows, vec![("r1", "r1"), ("r2", "r2")]);
}

#[test]
fn a_doc_created_before_blocks_existed_gets_a_blocks_map_on_first_insert() {
    let mut legacy = automerge::AutoCommit::new();
    legacy.put(ROOT, "kind", "doc").unwrap();
    let title = legacy.put_object(ROOT, "title", ObjType::Text).unwrap();
    legacy.splice_text(&title, 0, 0, "Old").unwrap();
    let mut content =
        Content::from_snapshot(&uuid::Uuid::now_v7().to_string(), &legacy.save()).unwrap();
    assert!(content.blocks().is_empty());
    content
        .insert_block(None, BlockType::Paragraph, "new")
        .unwrap();
    assert_eq!(texts(&content), vec!["new"]);
}

#[test]
fn block_edits_are_refused_on_a_post_it() {
    let mut postit = Content::create(NodeKind::PostIt, "hi").unwrap();
    assert!(
        postit
            .insert_block(None, BlockType::Paragraph, "x")
            .is_err()
    );
    assert!(postit.blocks().is_empty());
}

#[test]
fn a_table_row_move_and_cell_edit_merge_without_changing_column_identity() {
    let mut left = doc();
    let table = left.insert_block(None, BlockType::Table, "").unwrap();
    let first_column = left.add_table_column(&table).unwrap();
    let second_column = left.add_table_column(&table).unwrap();
    let first = left.insert_table_row(&table, None).unwrap();
    let second = left.insert_table_row(&table, Some(&first)).unwrap();
    left.replace_table_cell(&table, &first, &first_column, 0, 0, "a🦀b")
        .unwrap();

    let mut right = fork(&mut left);
    left.move_table_row(&table, &first, Some(&second)).unwrap();
    right
        .replace_table_cell(&table, &first, &first_column, 1, 2, "!")
        .unwrap();
    merge(&mut left, &mut right);

    assert_eq!(
        left.table_columns(&table).unwrap(),
        vec![first_column.clone(), second_column]
    );
    let block = &left.blocks()[0];
    assert_eq!(block.rows[0].id, second);
    assert_eq!(block.rows[1].id, first);
    assert!(block.rows[1].cells.contains(&(first_column, "a!b".into())));
    left.archive_table_row(&table, &first).unwrap();
    assert_eq!(left.blocks()[0].rows.len(), 1);
    assert!(left.insert_table_row(&table, Some(&first)).is_err());
}

#[test]
fn adding_a_column_preserves_the_keys_and_text_in_a_legacy_table() {
    let mut content = doc();
    let id = content.insert_block(None, BlockType::Table, "").unwrap();
    let row = content.insert_table_row(&id, None).unwrap();
    let doc = content.tracked_mut().doc_mut();
    let blocks = doc.get(ROOT, "blocks").unwrap().unwrap().1;
    let table = doc.get(blocks, id.as_str()).unwrap().unwrap().1;
    doc.delete(&table, "columns").unwrap();
    let rows = doc.get(table, "rows").unwrap().unwrap().1;
    let object = doc.get(rows, row.as_str()).unwrap().unwrap().1;
    let cells = doc.get(object, "cells").unwrap().unwrap().1;
    let text = doc.put_object(cells, "legacy", ObjType::Text).unwrap();
    doc.splice_text(text, 0, 0, "kept").unwrap();

    let added = content.add_table_column(&id).unwrap();
    assert_eq!(content.table_columns(&id).unwrap(), vec!["legacy", &added]);
    content
        .replace_table_cell(&id, &row, &added, 0, 0, "new")
        .unwrap();
    let cells = &content.blocks()[0].rows[0].cells;
    assert!(cells.contains(&("legacy".into(), "kept".into())));
    assert!(cells.contains(&(added, "new".into())));
}
