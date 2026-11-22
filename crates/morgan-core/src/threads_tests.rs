use crate::blocks::BlockType;
use crate::board::{Content, NodeKind};
use crate::threads::{ThreadAnchor, ThreadContext};

#[test]
fn threads_keep_context_and_follow_their_block() {
    let mut content = Content::create(NodeKind::Doc, "Returns policy").unwrap();
    let block = content
        .insert_block(None, BlockType::Paragraph, "Stoneware mugs ship in pairs")
        .unwrap();
    let anchor = ThreadAnchor {
        document: content.id().into(),
        block: Some(block.clone()),
        quote: Some("mugs".into()),
    };
    let context = ThreadContext {
        label: "Text".into(),
        location: "Paragraph".into(),
        excerpt: "Stoneware mugs ship in pairs".into(),
    };
    let id = content
        .create_thread(
            anchor,
            context.clone(),
            "Maya: do the mugs really ship in pairs?",
        )
        .unwrap();
    content
        .reply_thread(&id, "Priya: yes, boxed in pairs")
        .unwrap();
    content.convert_block(&block, BlockType::Heading).unwrap();
    let thread = &content.threads()[0];
    assert!(!thread.target_missing);
    assert_eq!(thread.messages.len(), 2);
    content.replace_text(&block, 10, 14, "jugs").unwrap();
    assert!(content.threads()[0].target_missing);
    assert_eq!(content.threads()[0].context, context);
    content.resolve_thread(&id, true).unwrap();
    assert!(content.threads()[0].resolved);
    content.resolve_thread(&id, false).unwrap();
    assert!(!content.threads()[0].resolved);
    content.archive_block(&block).unwrap();
    assert!(content.threads()[0].target_missing);
}

#[test]
fn thread_anchors_must_belong_to_the_document_and_point_to_existing_text() {
    let mut content = Content::create(NodeKind::Doc, "Returns policy").unwrap();
    let block = content
        .insert_block(None, BlockType::Paragraph, "Free returns for 30 days")
        .unwrap();
    let context = ThreadContext {
        label: "Text".into(),
        location: "body".into(),
        excerpt: "Free returns for 30 days".into(),
    };
    let wrong = ThreadAnchor {
        document: "other".into(),
        block: None,
        quote: None,
    };
    assert!(
        content
            .create_thread(wrong, context.clone(), "message")
            .is_err()
    );
    let missing = ThreadAnchor {
        document: content.id().into(),
        block: Some(block),
        quote: Some("missing".into()),
    };
    assert!(content.create_thread(missing, context, "message").is_err());
    assert!(content.threads().is_empty());
}
