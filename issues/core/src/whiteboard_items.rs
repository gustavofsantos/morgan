//! What is on a whiteboard: items and the arrows between boxes. The owner and an agent with a token
//! of the whiteboard write them.

use morgan_issues_model::{
    ITEM_TEXT_MAX, ItemColor, ItemDraft, ItemKind, ItemPatch, Whiteboard, WhiteboardItem,
    WhiteboardLink,
};

use crate::CoreError;
use crate::text::required;
use crate::whiteboards::find;
use crate::writes::Writing;

const ITEMS_MAX: usize = 500;
/// How far from the origin an item may be, on either axis.
const REACH: i32 = 100_000;
const SIDE_MIN: u32 = 40;
const SIDE_MAX: u32 = 4_000;
/// Room left between an item placed by the tracker and what is above it.
const GAP: i32 = 24;

impl Writing<'_> {
    /// The whiteboard, when the writer may write what is on it.
    fn surface(&self, id: &str) -> Result<Whiteboard, CoreError> {
        let whiteboard = find(self.tx.as_ref(), id)?;
        self.writer.on_whiteboard(&whiteboard.id)?;
        Ok(whiteboard)
    }

    pub(crate) fn add_item(&mut self, id: &str, draft: &ItemDraft) -> Result<String, CoreError> {
        let mut whiteboard = self.surface(id)?;
        if whiteboard.items.len() >= ITEMS_MAX {
            return Err(CoreError::Invalid(format!(
                "a whiteboard holds at most {ITEMS_MAX} items"
            )));
        }
        let (letter, color) = match draft.kind {
            ItemKind::Box => ('b', ItemColor::White),
            ItemKind::Note => ('n', ItemColor::Yellow),
            ItemKind::Text => ('t', ItemColor::White),
        };
        let text = written(draft.kind, &draft.text)?;
        let (width, height) = draft.kind.size_holding(&text);
        let (x, y) = draft.at.map_or_else(|| below(&whiteboard), within);
        whiteboard.last_item += 1;
        let item = format!("{letter}{}", whiteboard.last_item);
        whiteboard.items.push(WhiteboardItem {
            id: item.clone(),
            kind: draft.kind,
            x,
            y,
            width,
            height,
            color: draft.color.unwrap_or(color),
            text,
        });
        self.tx.put_whiteboard(&whiteboard)?;
        Ok(format!("Added {} {item}", draft.kind.word()))
    }

    pub(crate) fn edit_item(
        &mut self,
        id: &str,
        item: &str,
        patch: &ItemPatch,
    ) -> Result<String, CoreError> {
        let mut whiteboard = self.surface(id)?;
        let found = whiteboard.items.iter_mut().find(|one| one.id == item);
        let found = found.ok_or_else(|| no_item(item))?;
        if let Some(text) = &patch.text {
            found.text = written(found.kind, text)?;
            if found.kind == ItemKind::Text {
                found.height = found.kind.size_holding(&found.text).1;
            }
        }
        found.color = patch.color.unwrap_or(found.color);
        if let Some(at) = patch.at {
            (found.x, found.y) = within(at);
        }
        if let Some((width, height)) = patch.size {
            found.width = width.clamp(SIDE_MIN, SIDE_MAX);
            found.height = height.clamp(SIDE_MIN, SIDE_MAX);
        }
        self.tx.put_whiteboard(&whiteboard)?;
        Ok(format!("Saved {item}"))
    }

    pub(crate) fn remove_item(&mut self, id: &str, item: &str) -> Result<String, CoreError> {
        let mut whiteboard = self.surface(id)?;
        let before = whiteboard.items.len();
        whiteboard.items.retain(|one| one.id != item);
        if whiteboard.items.len() == before {
            return Err(no_item(item));
        }
        whiteboard
            .links
            .retain(|link| link.from != item && link.to != item);
        self.tx.put_whiteboard(&whiteboard)?;
        Ok(format!("Removed {item}"))
    }

    /// An item removed comes back under the id it had, which no other item can have taken.
    pub(crate) fn restore_item(
        &mut self,
        id: &str,
        item: WhiteboardItem,
        links: Vec<WhiteboardLink>,
    ) -> Result<String, CoreError> {
        self.writer.owner_only("puts removed items back")?;
        let mut whiteboard = self.surface(id)?;
        if !was_given(&whiteboard, &item) || whiteboard.items.len() >= ITEMS_MAX {
            return Err(CoreError::Invalid(format!(
                "`{}` cannot be put back on this whiteboard",
                item.id
            )));
        }
        let text = written(item.kind, &item.text)?;
        let (x, y) = within((item.x, item.y));
        let name = item.id.clone();
        whiteboard.items.push(WhiteboardItem {
            x,
            y,
            width: item.width.clamp(SIDE_MIN, SIDE_MAX),
            height: item.height.clamp(SIDE_MIN, SIDE_MAX),
            text,
            ..item
        });
        // An arrow whose other end is gone meanwhile stays gone.
        for link in links {
            let ours = link.from == name || link.to == name;
            if ours && joinable(&whiteboard, &link) {
                whiteboard.links.push(link);
            }
        }
        self.tx.put_whiteboard(&whiteboard)?;
        Ok(format!("Put back {name}"))
    }

    pub(crate) fn connect(&mut self, id: &str, from: &str, to: &str) -> Result<String, CoreError> {
        let mut whiteboard = self.surface(id)?;
        for end in [from, to] {
            let found = whiteboard.items.iter().find(|one| one.id == end);
            if found.ok_or_else(|| no_item(end))?.kind != ItemKind::Box {
                return Err(CoreError::Invalid(format!(
                    "`{end}` is not a box: arrows join boxes"
                )));
            }
        }
        let link = WhiteboardLink {
            from: from.to_owned(),
            to: to.to_owned(),
        };
        if from == to || whiteboard.links.contains(&link) {
            return Err(CoreError::Invalid(format!(
                "`{from}` cannot be joined to `{to}` again or to itself"
            )));
        }
        whiteboard.links.push(link);
        self.tx.put_whiteboard(&whiteboard)?;
        Ok(format!("Connected {from} to {to}"))
    }

    pub(crate) fn disconnect(
        &mut self,
        id: &str,
        from: &str,
        to: &str,
    ) -> Result<String, CoreError> {
        let mut whiteboard = self.surface(id)?;
        let before = whiteboard.links.len();
        whiteboard
            .links
            .retain(|link| link.from != from || link.to != to);
        if whiteboard.links.len() == before {
            return Err(CoreError::Invalid(format!(
                "there is no arrow from `{from}` to `{to}`"
            )));
        }
        self.tx.put_whiteboard(&whiteboard)?;
        Ok(format!("Disconnected {from} from {to}"))
    }
}

/// A box may be drawn before it is named; a note or a text is only what it says.
fn written(kind: ItemKind, text: &str) -> Result<String, CoreError> {
    match kind {
        ItemKind::Box => crate::text::optional("the text", text, ITEM_TEXT_MAX),
        ItemKind::Note | ItemKind::Text => required("the text", text, ITEM_TEXT_MAX),
    }
}

/// Whether the id was made for an item of this kind, and no item has it now.
fn was_given(whiteboard: &Whiteboard, item: &WhiteboardItem) -> bool {
    let letter = item.kind.word().chars().next();
    let mut id = item.id.chars();
    let made = id.next() == letter
        && id
            .as_str()
            .parse::<u32>()
            .is_ok_and(|number| number >= 1 && number <= whiteboard.last_item);
    made && whiteboard.items.iter().all(|one| one.id != item.id)
}

/// Whether an arrow can be drawn: between two different boxes, and not drawn already.
fn joinable(whiteboard: &Whiteboard, link: &WhiteboardLink) -> bool {
    let a_box = |id: &str| {
        let mut items = whiteboard.items.iter();
        items.any(|one| one.id == id && one.kind == ItemKind::Box)
    };
    link.from != link.to && a_box(&link.from) && a_box(&link.to) && !whiteboard.links.contains(link)
}

fn no_item(item: &str) -> CoreError {
    CoreError::Invalid(format!(
        "there is no item `{item}`; see them with: mi whiteboard show"
    ))
}

fn within((x, y): (i32, i32)) -> (i32, i32) {
    (x.clamp(-REACH, REACH), y.clamp(-REACH, REACH))
}

/// Under everything there, on the leftmost edge.
fn below(whiteboard: &Whiteboard) -> (i32, i32) {
    let left = whiteboard.items.iter().map(|item| item.x).min();
    let bottom = whiteboard
        .items
        .iter()
        .map(|item| item.y.saturating_add_unsigned(item.height))
        .max();
    within((
        left.unwrap_or(0),
        bottom.map_or(0, |edge| edge.saturating_add(GAP)),
    ))
}
