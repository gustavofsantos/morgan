//! A document compiled to Markdown (#192), for agents that read rather than patch. Read-only:
//! edits still go through block IDs. The title is the one `#` heading; document headings sit one
//! level below it. Tables get a `Column N` header row, as in the editor.

use crate::Result;
use crate::blocks::{Attr, Block, BlockMark, BlockType};
use crate::board::Content;

/// The document as Markdown, ending in a newline.
pub fn doc_markdown(content: &Content) -> Result<String> {
    let mut out = String::new();
    let title = content.text();
    if !title.trim().is_empty() {
        out.push_str(&format!("# {}", escape_block_start(&escape(&title))));
    }
    let mut numbering = Numbering::default();
    let mut previous_was_item = false;
    for block in content.blocks() {
        let Some(rendered) = render_block(content, &block, &mut numbering)? else {
            continue;
        };
        let is_item = block.block_type == BlockType::ListItem;
        if !out.is_empty() {
            out.push_str(if is_item && previous_was_item {
                "\n"
            } else {
                "\n\n"
            });
        }
        out.push_str(&rendered);
        previous_was_item = is_item;
    }
    out.push('\n');
    Ok(out)
}

fn render_block(
    content: &Content,
    block: &Block,
    numbering: &mut Numbering,
) -> Result<Option<String>> {
    if block.block_type != BlockType::ListItem {
        numbering.reset();
    }
    let text = || -> Result<String> { block_inline(content, block) };
    let rendered = match block.block_type {
        BlockType::Paragraph => Some(text()?).filter(|line| !line.is_empty()),
        BlockType::Heading => Some(heading(block, &text()?)),
        BlockType::ListItem => Some(list_item(block, &text()?, numbering)),
        BlockType::Code => Some(code(block)),
        BlockType::Quote => Some(quoted(&text()?)),
        BlockType::Callout => Some(format!("> [!NOTE]\n{}", quoted(&text()?))),
        BlockType::Question => Some(format!("**Question:** {}", text()?)),
        BlockType::Decision => Some(decision(block, &text()?)),
        BlockType::AgentNote => Some(agent_note(block, &text()?)),
        BlockType::Table => table(content, block)?,
    };
    Ok(rendered)
}

fn block_inline(content: &Content, block: &Block) -> Result<String> {
    let marks = if block.text.is_empty() {
        Vec::new()
    } else {
        content.block_marks(&block.id)?
    };
    let rendered = inline(&block.text, &marks);
    Ok(escape_block_start(&rendered).replace('\n', "\\\n"))
}

fn int_attr(block: &Block, key: &str) -> Option<i64> {
    match block.attrs.get(key) {
        Some(Attr::Int(value)) => Some(*value),
        _ => None,
    }
}

fn str_attr<'a>(block: &'a Block, key: &str) -> Option<&'a str> {
    match block.attrs.get(key) {
        Some(Attr::Str(value)) => Some(value.as_str()),
        _ => None,
    }
}

fn heading(block: &Block, text: &str) -> String {
    let level = int_attr(block, "level").unwrap_or(1).clamp(1, 3) as usize;
    format!("{} {text}", "#".repeat(level + 1))
}

/// Ordered items are numbered per level from consecutive items, as the editor does.
#[derive(Default)]
struct Numbering {
    counts: Vec<usize>,
}

impl Numbering {
    fn reset(&mut self) {
        self.counts.clear();
    }

    fn next(&mut self, level: usize, ordered: bool) -> usize {
        self.counts.resize(level + 1, 0);
        self.counts[level] = if ordered { self.counts[level] + 1 } else { 0 };
        self.counts[level]
    }
}

fn list_item(block: &Block, text: &str, numbering: &mut Numbering) -> String {
    let level = int_attr(block, "indent").unwrap_or(0).clamp(0, 5) as usize;
    let kind = str_attr(block, "list").unwrap_or("bullet");
    let number = numbering.next(level, kind == "ordered");
    let marker = match kind {
        "ordered" => format!("{number}."),
        "check" if matches!(block.attrs.get("checked"), Some(Attr::Bool(true))) => "- [x]".into(),
        "check" => "- [ ]".into(),
        _ => "-".into(),
    };
    let indent = "    ".repeat(level);
    let body = text.replace("\\\n", &format!("\\\n{indent}    "));
    format!("{indent}{marker} {body}")
}

fn code(block: &Block) -> String {
    let longest = longest_run(&block.text, '`');
    let fence = "`".repeat(longest.max(2) + 1);
    let language = str_attr(block, "language").unwrap_or("");
    format!("{fence}{language}\n{}\n{fence}", block.text)
}

fn quoted(text: &str) -> String {
    text.split('\n')
        .map(|line| format!("> {line}").trim_end().to_owned())
        .collect::<Vec<_>>()
        .join("\n")
}

fn decision(block: &Block, text: &str) -> String {
    let status = match str_attr(block, "status") {
        Some("accepted") => "accepted",
        _ => "proposed",
    };
    format!("**Decision ({status}):** {text}")
}

fn agent_note(block: &Block, text: &str) -> String {
    let label = match str_attr(block, "author").map(str::trim) {
        Some(author) if !author.is_empty() => format!("Agent note from {}", escape(author)),
        _ => "Agent note".to_owned(),
    };
    quoted(&format!("**{label}:** {text}"))
}

fn table(content: &Content, block: &Block) -> Result<Option<String>> {
    let columns = content.table_columns(&block.id)?;
    if columns.is_empty() {
        return Ok(None);
    }
    let header: Vec<String> = (1..=columns.len()).map(|n| format!("Column {n}")).collect();
    let mut lines = vec![
        table_row(&header),
        table_row(&vec!["---".to_owned(); columns.len()]),
    ];
    for row in &block.rows {
        let cells: Vec<String> = columns
            .iter()
            .map(|key| {
                let cell = row.cells.iter().find(|(column, _)| column == key);
                table_cell(cell.map_or("", |(_, text)| text.as_str()))
            })
            .collect();
        lines.push(table_row(&cells));
    }
    Ok(Some(lines.join("\n")))
}

fn table_row(cells: &[String]) -> String {
    format!("| {} |", cells.join(" | "))
}

fn table_cell(text: &str) -> String {
    escape(text).replace('|', "\\|").replace('\n', "<br>")
}

fn longest_run(text: &str, wanted: char) -> usize {
    let (mut longest, mut current) = (0, 0);
    for ch in text.chars() {
        current = if ch == wanted { current + 1 } else { 0 };
        longest = longest.max(current);
    }
    longest
}

/// A wrapping inline style, outermost first. Inline code is not one: each code run is its own span.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord)]
enum Style {
    Link(String),
    Bold,
    Italic,
    Strike,
}

impl Style {
    fn open(&self) -> &'static str {
        match self {
            Self::Link(_) => "[",
            Self::Bold => "**",
            Self::Italic => "*",
            Self::Strike => "~~",
        }
    }

    fn close(&self) -> String {
        match self {
            Self::Link(href) => format!("]({})", href.replace(' ', "%20").replace(')', "%29")),
            other => other.open().to_owned(),
        }
    }
}

/// What a mark means here: a wrapping style, inline code, or nothing.
fn style_of(mark: &BlockMark) -> Option<Option<Style>> {
    match (mark.name.as_str(), &mark.value) {
        ("bold", Attr::Bool(true)) => Some(Some(Style::Bold)),
        ("italic", Attr::Bool(true)) => Some(Some(Style::Italic)),
        ("strike", Attr::Bool(true)) => Some(Some(Style::Strike)),
        ("code", Attr::Bool(true)) => Some(None),
        ("link", Attr::Str(href)) if !href.is_empty() => Some(Some(Style::Link(href.clone()))),
        _ => None,
    }
}

/// The marks that cover `[start, end)`: wrapping styles, the one that runs furthest first (so it
/// opens outermost), and whether the run is code.
fn styles_at(marks: &[BlockMark], start: usize, end: usize) -> (Vec<Style>, bool) {
    let mut styles: Vec<(Style, usize)> = Vec::new();
    let mut code = false;
    for mark in marks
        .iter()
        .filter(|mark| mark.start <= start && mark.end >= end)
    {
        match style_of(mark) {
            Some(Some(style)) => styles.push((style, mark.end)),
            Some(None) => code = true,
            None => {}
        }
    }
    styles.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    let mut ordered: Vec<Style> = Vec::new();
    for (style, _) in styles {
        if !ordered.contains(&style) {
            ordered.push(style);
        }
    }
    (ordered, code)
}

/// Block text with its marks as Markdown. Offsets are Unicode scalar values.
fn inline(text: &str, marks: &[BlockMark]) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut cuts: Vec<usize> = vec![0, chars.len()];
    for mark in marks {
        cuts.push(mark.start.min(chars.len()));
        cuts.push(mark.end.min(chars.len()));
    }
    cuts.sort_unstable();
    cuts.dedup();
    let mut out = String::new();
    let mut open: Vec<Style> = Vec::new();
    for pair in cuts.windows(2) {
        let (styles, code) = styles_at(marks, pair[0], pair[1]);
        restyle(&mut out, &mut open, styles);
        let segment: String = chars[pair[0]..pair[1]].iter().collect();
        out.push_str(&if code {
            code_span(&segment)
        } else {
            escape(&segment)
        });
    }
    restyle(&mut out, &mut open, Vec::new());
    out
}

/// Closes the styles that end here (innermost first) and opens the ones that start.
fn restyle(out: &mut String, open: &mut Vec<Style>, wanted: Vec<Style>) {
    let keep = open
        .iter()
        .take_while(|style| wanted.contains(style))
        .count();
    while open.len() > keep {
        if let Some(style) = open.pop() {
            out.push_str(&style.close());
        }
    }
    for style in wanted {
        if !open.contains(&style) {
            out.push_str(style.open());
            open.push(style);
        }
    }
}

fn code_span(text: &str) -> String {
    let ticks = "`".repeat(longest_run(text, '`') + 1);
    let pad = if text.starts_with('`') || text.ends_with('`') {
        " "
    } else {
        ""
    };
    format!("{ticks}{pad}{text}{pad}{ticks}")
}

/// Escapes characters that would start Markdown syntax inside a line.
fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for ch in text.chars() {
        if matches!(ch, '\\' | '`' | '*' | '_' | '[' | ']' | '<' | '>' | '~') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

/// Escapes what would turn a line into a heading, quote, list item or rule.
fn escape_block_start(text: &str) -> String {
    if text.starts_with(['#', '-', '+', '=']) {
        return format!("\\{text}");
    }
    let digits = text.chars().take_while(char::is_ascii_digit).count();
    match text[digits..].chars().next() {
        Some('.' | ')') if digits > 0 => format!("{}\\{}", &text[..digits], &text[digits..]),
        _ => text.to_owned(),
    }
}
