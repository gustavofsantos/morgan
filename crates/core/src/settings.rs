//! Configurações: where the data is, which agents wrote in it, and the export of every board.

use morgan_protocol::{
    AgentSeen, Author, BoardContent, EXPORT_FORMAT, EXPORT_VERSION, Export, Settings,
};

use crate::{Core, CoreError, Ctx, boards};

impl Core {
    /// Names the file the store keeps the data in, for Configurações.
    pub fn with_location(mut self, location: impl Into<String>) -> Self {
        self.location = Some(location.into());
        self
    }

    pub fn settings(&mut self, ctx: &Ctx) -> Result<Settings, CoreError> {
        let tx = self.store.begin()?;
        let mut agents: Vec<AgentSeen> = tx
            .authors(&ctx.workspace)?
            .into_iter()
            .filter_map(|(author, changes, last_at)| match author {
                Author::Agent { name } => Some(AgentSeen {
                    name,
                    changes,
                    last_at,
                }),
                Author::Person => None,
            })
            .collect();
        agents.sort_by(|a, b| b.last_at.cmp(&a.last_at).then(a.name.cmp(&b.name)));
        Ok(Settings {
            database: self.location.clone(),
            agents,
        })
    }

    /// Every board that is not archived, as it is now, in the order of Início.
    pub fn previews(&mut self, ctx: &Ctx) -> Result<Vec<BoardContent>, CoreError> {
        let boards = self.list_boards(ctx)?;
        let tx = self.store.begin()?;
        boards
            .iter()
            .map(|board| boards::board_content(tx.as_ref(), &ctx.workspace, &board.id))
            .collect()
    }

    /// The boards of [`Core::previews`], to keep as a file.
    pub fn export(&mut self, ctx: &Ctx) -> Result<Export, CoreError> {
        let exported_at = self.now();
        Ok(Export {
            format: EXPORT_FORMAT.into(),
            version: EXPORT_VERSION,
            exported_at,
            boards: self.previews(ctx)?,
        })
    }
}
