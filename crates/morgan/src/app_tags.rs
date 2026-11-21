//! Tag commands for the desktop app. Each one is the same core call that `morgan mcp` makes.

use morgan_core::item_tags::ItemTag;
use morgan_core::tags::{TagNode, TagRef, TaggedItem};

use super::{AppState, lock};

fn text(error: morgan_core::Error) -> String {
    error.to_string()
}

impl AppState {
    pub(crate) fn tags_tree(&self) -> Result<Vec<TagNode>, String> {
        lock(self)?.store.tag_tree().map_err(text)
    }

    pub(crate) fn create_tag(
        &self,
        parent_id: Option<String>,
        name: String,
    ) -> Result<String, String> {
        lock(self)?
            .store
            .create_tag(parent_id.as_deref(), &name)
            .map_err(text)
    }

    pub(crate) fn rename_tag(&self, tag_id: String, name: String) -> Result<(), String> {
        lock(self)?.store.rename_tag(&tag_id, &name).map_err(text)
    }

    pub(crate) fn move_tag(&self, tag_id: String, parent_id: Option<String>) -> Result<(), String> {
        lock(self)?
            .store
            .move_tag(&tag_id, parent_id.as_deref())
            .map_err(text)
    }

    pub(crate) fn archive_tag(&self, tag_id: String) -> Result<(), String> {
        lock(self)?.store.archive_tag(&tag_id).map_err(text)
    }

    pub(crate) fn merge_tag(&self, from_id: String, into_id: String) -> Result<(), String> {
        lock(self)?
            .store
            .merge_tag(&from_id, &into_id)
            .map_err(text)
    }

    pub(crate) fn apply_tag(&self, target_id: String, tag_id: String) -> Result<(), String> {
        lock(self)?
            .store
            .apply_tag(&target_id, &tag_id)
            .map_err(text)
    }

    pub(crate) fn remove_tag(&self, target_id: String, tag_id: String) -> Result<(), String> {
        lock(self)?
            .store
            .remove_tag(&target_id, &tag_id)
            .map_err(text)
    }

    pub(crate) fn tag_items(&self, tag_id: String) -> Result<Vec<TaggedItem>, String> {
        lock(self)?.store.tag_items(&tag_id).map_err(text)
    }

    pub(crate) fn tags_of(&self, target_id: String) -> Result<Vec<TagRef>, String> {
        lock(self)?.store.tags_of(&target_id).map_err(text)
    }

    pub(crate) fn untagged_items(&self) -> Result<Vec<TaggedItem>, String> {
        lock(self)?.store.untagged_items().map_err(text)
    }

    pub(crate) fn item_tags(&self) -> Result<Vec<ItemTag>, String> {
        lock(self)?.store.item_tags().map_err(text)
    }
}
